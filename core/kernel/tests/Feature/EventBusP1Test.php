<?php

namespace Tests\Feature;

use App\Models\ModuleRegistry;
use App\Models\User;
use App\Services\EventBusService;
use App\Services\JwtTokenService;
use Illuminate\Http\Client\Request as HttpClientRequest;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Redis;
use Tests\TestCase;

class EventBusP1Test extends TestCase
{
    public function test_publish_appends_to_redis_stream_and_delivers_signed_webhook(): void
    {
        $sourceId = 'p1-src-' . time();
        $subId = 'p1-sub-' . time();
        $secret = 'mos_webhook_shared_secret_1234567890';

        $source = ModuleRegistry::create([
            'module_id' => $sourceId,
            'name' => 'P1 Source',
            'frontend_type' => 'iframe',
            'remote_entry_url' => "/modules/{$sourceId}/index.html",
            'webhook_url' => 'http://p1-src-api:4101/hooks/events',
            'secret_key_encrypted' => $secret,
            'secret_key_preview' => 'mos_webh...7890',
            'subscribed_events' => ['ORDER_*'],
            'is_active' => true,
        ]);

        $subscriber = ModuleRegistry::create([
            'module_id' => $subId,
            'name' => 'P1 Subscriber',
            'frontend_type' => 'iframe',
            'remote_entry_url' => "/modules/{$subId}/index.html",
            'webhook_url' => 'http://p1-sub-api:4102/hooks/events',
            'secret_key_encrypted' => $secret,
            'secret_key_preview' => 'mos_webh...7890',
            'subscribed_events' => ['ORDER_*'],
            'is_active' => true,
        ]);

        Http::fake([
            'http://p1-sub-api:4102/hooks/events' => Http::response(['ok' => true], 200),
            'http://p1-src-api:4101/hooks/events' => Http::response(['ok' => true], 200),
        ]);

        try {
            $event = app(EventBusService::class)->publish(
                'ORDER_CREATED',
                ['order_id' => 77],
                $sourceId,
                'public'
            );

            $this->assertNotEmpty($event['stream_id'] ?? null);
            $this->assertMatchesRegularExpression('/^\d+-\d+$/', (string) $event['stream_id']);

            $entries = Redis::connection()->command('XRANGE', [
                EventBusService::STREAM_KEY,
                $event['stream_id'],
                $event['stream_id'],
            ]);
            $this->assertNotEmpty($entries);

            // Source module must NOT receive its own webhook
            Http::assertNotSent(fn(HttpClientRequest $req) => str_contains($req->url(), 'p1-src-api'));

            // Non-public events MUST NOT be dispatched to external webhooks
            app(EventBusService::class)->publish('ORDER_SECRET', ['x' => 1], $sourceId, 'user', 1);
            app(EventBusService::class)->publish('ORDER_ADMIN', ['x' => 2], $sourceId, 'admin');
            Http::assertNotSent(fn(HttpClientRequest $req) => ($req->header('X-Event-Name')[0] ?? '') === 'ORDER_SECRET');
            Http::assertNotSent(fn(HttpClientRequest $req) => ($req->header('X-Event-Name')[0] ?? '') === 'ORDER_ADMIN');

            // Subscriber must receive a properly signed canonical HMAC-SHA256 webhook
            Http::assertSent(function (HttpClientRequest $req) use ($secret) {
                if (!str_contains($req->url(), 'p1-sub-api')) {
                    return false;
                }
                $ts = $req->header('X-Timestamp')[0] ?? '';
                $nonce = $req->header('X-Nonce')[0] ?? '';
                $sig = $req->header('X-HMAC-Signature')[0] ?? '';
                $canonical = "POST\n/hooks/events\n{$ts}\n{$nonce}\n{$req->body()}";
                $expected = hash_hmac('sha256', $canonical, $secret);
                return ($req->header('X-Module-ID')[0] ?? '') === 'core-kernel'
                    && ($req->header('X-Event-Name')[0] ?? '') === 'ORDER_CREATED'
                    && hash_equals($expected, $sig);
            });
        } finally {
            $source->delete();
            $subscriber->delete();
        }
    }

    public function test_scoped_module_token_cannot_access_core_or_admin_endpoints(): void
    {
        $moduleId = 'p1-priv-' . time();
        $email = 'p1-token-user@modular-os.internal';
        User::where('email', $email)->delete();

        $user = User::create([
            'email' => $email,
            'password' => Hash::make('StrongPass123!'),
            'display_name' => 'Token User',
            'global_role' => 'super_admin',
            'status' => 'active',
        ]);

        $module = ModuleRegistry::create([
            'module_id' => $moduleId,
            'name' => 'P1 Private Module',
            'frontend_type' => 'iframe',
            'remote_entry_url' => "/modules/{$moduleId}/index.html",
            'secret_key_encrypted' => 'mos_priv_p1_secret_1234567890',
            'secret_key_preview' => 'mos_priv...7890',
            'requires_auth' => true,
            'is_active' => true,
        ]);

        try {
            $coreToken = app(JwtTokenService::class)->issue($user)['token'];
            $res = $this->postJson("/api/modules/{$moduleId}/token", [], [
                'Authorization' => 'Bearer ' . $coreToken,
            ])->assertStatus(200)
                ->assertJsonPath('module_id', $moduleId);

            $scopedToken = (string) $res->json('token');
            $this->assertNotEmpty($scopedToken);

            // Scoped module token MUST be rejected on Core/CAMS/Admin endpoints
            $this->getJson('/api/extensions/cams/me', ['Authorization' => 'Bearer ' . $scopedToken])
                ->assertStatus(401);
            $this->getJson('/api/admin/modules', ['Authorization' => 'Bearer ' . $scopedToken])
                ->assertStatus(401);
            $this->postJson('/api/events/ticket', [], ['Authorization' => 'Bearer ' . $scopedToken])
                ->assertStatus(401);
        } finally {
            $module->delete();
            $user->delete();
        }
    }
}
