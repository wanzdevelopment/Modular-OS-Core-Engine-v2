<?php

namespace Tests\Feature;

use App\Models\ModuleRegistry;
use App\Models\User;
use App\Services\JwtTokenService;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;
use Tests\TestCase;

class GatekeeperMiddlewareTest extends TestCase
{
    protected string $testModuleId = 'test-gatekeeper-module';
    protected string $rawSecretKey = 'mos_test_secret_key_1234567890abcdef';
    protected ?ModuleRegistry $module = null;

    protected function setUp(): void
    {
        parent::setUp();
        config()->set('modular.jwt.secret', 'testing_modular_os_cams_jwt_secret_key_2026_32bytes');

        ModuleRegistry::where('module_id', $this->testModuleId)->delete();

        $this->module = ModuleRegistry::create([
            'module_id' => $this->testModuleId,
            'name' => 'Gatekeeper Test Module',
            'frontend_type' => 'iframe',
            'remote_entry_url' => '/modules/test/index.html',
            'secret_key_encrypted' => $this->rawSecretKey,
            'secret_key_preview' => 'mos_test...cdef',
            'is_active' => true,
            'requires_auth' => false,
        ]);
    }

    protected function tearDown(): void
    {
        $this->module?->delete();
        parent::tearDown();
    }

    private function signCanonical(string $method, string $path, string $timestamp, string $nonce, string $rawBody): string
    {
        $canonical = strtoupper($method) . "\n{$path}\n{$timestamp}\n{$nonce}\n{$rawBody}";
        return hash_hmac('sha256', $canonical, $this->rawSecretKey);
    }

    public function test_missing_module_id_rejected(): void
    {
        $this->postJson('/api/event-bus/publish', ['event' => 'TEST_EVENT', 'payload' => ['foo' => 'bar']])
            ->assertStatus(403)
            ->assertJson(['success' => false, 'error_code' => 'MISSING_MODULE_ID']);
    }

    public function test_inactive_or_unknown_module_rejected(): void
    {
        $this->withHeader('X-Module-ID', 'non-existent-module')
            ->postJson('/api/event-bus/publish', ['event' => 'TEST_EVENT', 'payload' => []])
            ->assertStatus(403)
            ->assertJson(['success' => false, 'error_code' => 'UNAUTHORIZED_OR_INACTIVE_MODULE']);
    }

    public function test_missing_timestamp_rejected(): void
    {
        $this->withHeaders([
            'X-Module-ID' => $this->testModuleId,
            'X-Nonce' => Str::random(16),
            'X-HMAC-Signature' => 'any_sig',
        ])->postJson('/api/event-bus/publish', ['event' => 'TEST_EVENT', 'payload' => []])
            ->assertStatus(403)
            ->assertJson(['success' => false, 'error_code' => 'MISSING_TIMESTAMP']);
    }

    public function test_missing_nonce_rejected(): void
    {
        $this->withHeaders([
            'X-Module-ID' => $this->testModuleId,
            'X-Timestamp' => (string) time(),
            'X-HMAC-Signature' => 'any_sig',
        ])->postJson('/api/event-bus/publish', ['event' => 'TEST_EVENT', 'payload' => []])
            ->assertStatus(403)
            ->assertJson(['success' => false, 'error_code' => 'MISSING_OR_INVALID_NONCE']);
    }

    public function test_missing_hmac_signature_rejected(): void
    {
        $this->withHeaders([
            'X-Module-ID' => $this->testModuleId,
            'X-Timestamp' => (string) time(),
            'X-Nonce' => Str::random(16),
        ])->postJson('/api/event-bus/publish', ['event' => 'TEST_EVENT', 'payload' => []])
            ->assertStatus(403)
            ->assertJson(['success' => false, 'error_code' => 'MISSING_HMAC_SIGNATURE']);
    }

    public function test_raw_body_only_signature_rejected(): void
    {
        $data = ['event' => 'TEST_EVENT', 'payload' => []];
        $payload = json_encode($data);
        $rawOnlySig = hash_hmac('sha256', $payload, $this->rawSecretKey);

        $this->withHeaders([
            'X-Module-ID' => $this->testModuleId,
            'X-Timestamp' => (string) time(),
            'X-Nonce' => Str::random(16),
            'X-HMAC-Signature' => $rawOnlySig,
        ])->postJson('/api/event-bus/publish', $data)
            ->assertStatus(403)
            ->assertJson(['success' => false, 'error_code' => 'INVALID_HMAC_SIGNATURE']);
    }

    public function test_replay_attack_rejected_when_timestamp_skewed(): void
    {
        $oldTimestamp = (string) (time() - 400);
        $nonce = Str::random(16);
        $data = ['event' => 'TEST_EVENT', 'payload' => []];
        $payload = json_encode($data);
        $sig = $this->signCanonical('POST', '/api/event-bus/publish', $oldTimestamp, $nonce, $payload);

        $this->withHeaders([
            'X-Module-ID' => $this->testModuleId,
            'X-Timestamp' => $oldTimestamp,
            'X-Nonce' => $nonce,
            'X-HMAC-Signature' => $sig,
        ])->postJson('/api/event-bus/publish', $data)
            ->assertStatus(403)
            ->assertJson(['success' => false, 'error_code' => 'REPLAY_ATTACK_DETECTED']);
    }

    public function test_valid_canonical_hmac_passes_and_reused_nonce_is_rejected(): void
    {
        $timestamp = (string) time();
        $nonce = 'nonce_' . Str::random(16);
        $data = ['event' => 'TEST_EVENT_PASSED', 'payload' => ['status' => 'ok']];
        $payload = json_encode($data);
        $signature = $this->signCanonical('POST', '/api/event-bus/publish', $timestamp, $nonce, $payload);

        $headers = [
            'X-Module-ID' => $this->testModuleId,
            'X-Timestamp' => $timestamp,
            'X-Nonce' => $nonce,
            'X-HMAC-Signature' => $signature,
        ];

        $this->withHeaders($headers)
            ->postJson('/api/event-bus/publish', $data)
            ->assertStatus(201)
            ->assertJson(['success' => true])
            ->assertJsonPath('event.source_module', $this->testModuleId);

        // Exact replay with same nonce must be blocked
        $this->withHeaders($headers)
            ->postJson('/api/event-bus/publish', $data)
            ->assertStatus(403)
            ->assertJson(['success' => false, 'error_code' => 'REPLAY_NONCE_DETECTED']);
    }

    public function test_requires_auth_module_checks_valid_active_jwt(): void
    {
        $this->module->requires_auth = true;
        $this->module->save();

        $user = User::create([
            'email' => 'gk-auth-test@modular-os.internal',
            'password' => Hash::make('SecretPass123!'),
            'display_name' => 'GK User',
            'global_role' => 'user',
            'status' => 'active',
        ]);

        $token = app(JwtTokenService::class)->issue($user)['token'];
        $data = ['event' => 'AUTH_EVENT', 'payload' => ['ok' => true]];
        $payload = json_encode($data);

        // Missing Authorization header
        $ts1 = (string) time();
        $n1 = 'nonce_' . Str::random(16);
        $this->withHeaders([
            'X-Module-ID' => $this->testModuleId,
            'X-Timestamp' => $ts1,
            'X-Nonce' => $n1,
            'X-HMAC-Signature' => $this->signCanonical('POST', '/api/event-bus/publish', $ts1, $n1, $payload),
        ])->postJson('/api/event-bus/publish', $data)
            ->assertStatus(401)
            ->assertJson(['error_code' => 'AUTH_TOKEN_REQUIRED']);

        // Valid JWT passes
        $ts2 = (string) time();
        $n2 = 'nonce_' . Str::random(16);
        $this->withHeaders([
            'X-Module-ID' => $this->testModuleId,
            'X-Timestamp' => $ts2,
            'X-Nonce' => $n2,
            'X-HMAC-Signature' => $this->signCanonical('POST', '/api/event-bus/publish', $ts2, $n2, $payload),
            'Authorization' => 'Bearer ' . $token,
        ])->postJson('/api/event-bus/publish', $data)
            ->assertStatus(201);

        $user->delete();
    }

    public function test_reserved_core_events_are_rejected(): void
    {
        foreach (['MODULE_DELETED', 'USER_PROFILE_UPDATED', 'core_internal'] as $eventName) {
            $data = ['event' => $eventName, 'payload' => []];
            $payload = json_encode($data);
            $ts = (string) time();
            $nonce = 'nonce_' . Str::random(16);

            $this->withHeaders([
                'X-Module-ID' => $this->testModuleId,
                'X-Timestamp' => $ts,
                'X-Nonce' => $nonce,
                'X-HMAC-Signature' => $this->signCanonical('POST', '/api/event-bus/publish', $ts, $nonce, $payload),
            ])->postJson('/api/event-bus/publish', $data)
                ->assertStatus(403)
                ->assertJson(['error_code' => 'RESERVED_CORE_EVENT']);
        }
    }

    public function test_allowed_events_and_allowed_scopes_acl_are_enforced(): void
    {
        $send = function (array $data) {
            $payload = json_encode($data);
            $ts = (string) time();
            $nonce = 'nonce_' . Str::random(16);
            return $this->withHeaders([
                'X-Module-ID' => $this->testModuleId,
                'X-Timestamp' => $ts,
                'X-Nonce' => $nonce,
                'X-HMAC-Signature' => $this->signCanonical('POST', '/api/event-bus/publish', $ts, $nonce, $payload),
            ])->postJson('/api/event-bus/publish', $data);
        };

        // Whitelist ['ALLOWED_ONE'] permits ALLOWED_ONE and denies OTHER_EVENT
        $this->module->allowed_events = ['ALLOWED_ONE'];
        $this->module->save();
        $send(['event' => 'ALLOWED_ONE', 'payload' => []])->assertStatus(201);
        $send(['event' => 'OTHER_EVENT', 'payload' => []])
            ->assertStatus(403)
            ->assertJson(['error_code' => 'EVENT_NOT_ALLOWED']);

        // Empty whitelist [] denies all publishing
        $this->module->allowed_events = [];
        $this->module->save();
        $send(['event' => 'ALLOWED_ONE', 'payload' => []])
            ->assertStatus(403)
            ->assertJson(['error_code' => 'EVENT_NOT_ALLOWED']);

        // Admin scope denied by default, allowed when explicitly listed
        $this->module->allowed_events = ['ALLOWED_ONE'];
        $this->module->allowed_scopes = null;
        $this->module->save();
        $send(['event' => 'ALLOWED_ONE', 'payload' => [], 'scope' => 'admin'])
            ->assertStatus(403)
            ->assertJson(['error_code' => 'SCOPE_NOT_ALLOWED']);

        $this->module->allowed_scopes = ['public', 'admin'];
        $this->module->save();
        $send(['event' => 'ALLOWED_ONE', 'payload' => [], 'scope' => 'admin'])
            ->assertStatus(201);
    }

    public function test_issue_sse_ticket_requires_auth(): void
    {
        $this->postJson('/api/events/ticket')->assertStatus(401);

        $user = User::create([
            'email' => 'sse-ticket-test@modular-os.internal',
            'password' => Hash::make('SecretPass123!'),
            'display_name' => 'Ticket User',
            'global_role' => 'user',
            'status' => 'active',
        ]);

        try {
            $token = app(JwtTokenService::class)->issue($user)['token'];
            $res = $this->withHeader('Authorization', 'Bearer ' . $token)
                ->postJson('/api/events/ticket');

            // In container tests Redis is connected (201); without Redis returns 503.
            $this->assertContains($res->status(), [201, 503]);
            if ($res->status() === 201) {
                $res->assertJsonStructure(['success', 'ticket', 'expires_in']);
            }
        } finally {
            $user->delete();
        }
    }

    public function test_legacy_compact_hmac_is_rejected_and_nonce_window_covers_replay_skew(): void
    {
        $skew = (int) config('modular.gatekeeper.timestamp_skew_seconds');
        $nonceTtl = (int) config('modular.gatekeeper.nonce_ttl_seconds');
        $this->assertGreaterThanOrEqual(2 * $skew, $nonceTtl);

        $ts = (string) time();
        $nonce = 'nonce_' . Str::random(16);
        $data = ['event' => 'LEGACY_SIG_TEST', 'payload' => []];
        $payload = json_encode($data);
        $compactSig = hash_hmac('sha256', "{$payload}:{$ts}:{$nonce}", $this->rawSecretKey);

        $this->withHeaders([
            'X-Module-ID' => $this->testModuleId,
            'X-Timestamp' => $ts,
            'X-Nonce' => $nonce,
            'X-HMAC-Signature' => $compactSig,
        ])->postJson('/api/event-bus/publish', $data)
            ->assertStatus(403)
            ->assertJson(['error_code' => 'INVALID_HMAC_SIGNATURE']);
    }
}
