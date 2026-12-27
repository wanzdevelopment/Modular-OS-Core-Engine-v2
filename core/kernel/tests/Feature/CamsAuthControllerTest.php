<?php

namespace Tests\Feature;

use App\Models\User;
use App\Services\JwtTokenService;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

class CamsAuthControllerTest extends TestCase
{
    protected function setUp(): void
    {
        parent::setUp();
        config()->set('modular.jwt.secret', 'testing_modular_os_cams_jwt_secret_key_2026_32bytes');
        config()->set('modular.cams.superadmin_enabled', false);
        config()->set('modular.cams.superadmin_password', '');
        User::where('email', 'admin@modular-os.internal')->delete();
        User::where('email', 'testuser@modular-os.internal')->delete();
        User::where('email', 'banned@modular-os.internal')->delete();
    }

    protected function tearDown(): void
    {
        User::whereIn('email', [
            'admin@modular-os.internal',
            'testuser@modular-os.internal',
            'banned@modular-os.internal',
        ])->delete();
        parent::tearDown();
    }

    public function test_superadmin_auto_creation_blocked_when_config_disabled(): void
    {
        $response = $this->postJson('/api/extensions/cams/login', [
            'email' => 'admin@modular-os.internal',
            'password' => 'StrongPassword123!',
        ]);

        $response->assertStatus(401)
            ->assertJson([
                'success' => false,
                'message' => 'Invalid email or password.',
            ]);

        $this->assertDatabaseMissing('users', [
            'email' => 'admin@modular-os.internal',
        ]);
    }

    public function test_superadmin_auto_creation_blocked_when_password_empty(): void
    {
        config()->set('modular.cams.superadmin_enabled', true);
        config()->set('modular.cams.superadmin_password', '');

        $response = $this->postJson('/api/extensions/cams/login', [
            'email' => 'admin@modular-os.internal',
            'password' => 'admin123',
        ]);

        $response->assertStatus(401);
        $this->assertDatabaseMissing('users', [
            'email' => 'admin@modular-os.internal',
        ]);
    }

    public function test_superadmin_auto_creation_and_jwt_generation_when_enabled(): void
    {
        config()->set('modular.cams.superadmin_enabled', true);
        config()->set('modular.cams.superadmin_password', 'VeryStrongBootstrapPass#2026');

        $response = $this->postJson('/api/extensions/cams/login', [
            'email' => 'admin@modular-os.internal',
            'password' => 'VeryStrongBootstrapPass#2026',
        ]);

        $expectedTtl = (int) config('modular.jwt.ttl_seconds', 900);
        $response->assertStatus(200)
            ->assertJson([
                'success' => true,
                'expires_in' => $expectedTtl,
            ])
            ->assertJsonStructure([
                'token',
                'user' => ['id', 'uuid', 'email', 'displayName', 'globalRole'],
            ]);

        $token = $response->json('token');
        $jwt = app(JwtTokenService::class);
        $decoded = $jwt->decode($token);

        $this->assertEquals((string) $response->json('user.id'), (string) $decoded->sub);
        $this->assertEquals('super_admin', $decoded->role);
        $this->assertEquals(config('modular.jwt.issuer'), $decoded->iss);
        $this->assertNotEmpty($decoded->jti);
        $this->assertEquals($expectedTtl, $decoded->exp - $decoded->iat);
    }

    public function test_cams_me_and_logout_revocation(): void
    {
        $this->getJson('/api/extensions/cams/me')->assertStatus(401);

        $user = User::create([
            'email' => 'testuser@modular-os.internal',
            'password' => Hash::make('secret12345'),
            'display_name' => 'Tester',
            'global_role' => 'user',
            'status' => 'active',
        ]);

        $issued = app(JwtTokenService::class)->issue($user);

        $this->withHeader('Authorization', 'Bearer ' . $issued['token'])
            ->getJson('/api/extensions/cams/me')
            ->assertStatus(200)
            ->assertJson([
                'success' => true,
                'user' => [
                    'email' => 'testuser@modular-os.internal',
                    'displayName' => 'Tester',
                ],
            ]);

        $this->withHeader('Authorization', 'Bearer ' . $issued['token'])
            ->postJson('/api/extensions/cams/logout')
            ->assertStatus(200)
            ->assertJson(['success' => true]);

        $this->withHeader('Authorization', 'Bearer ' . $issued['token'])
            ->getJson('/api/extensions/cams/me')
            ->assertStatus(401);

        $user->delete();
    }

    public function test_update_profile_rejects_banned_user_and_invalid_avatar_scheme(): void
    {
        $banned = User::create([
            'email' => 'banned@modular-os.internal',
            'password' => Hash::make('secret12345'),
            'display_name' => 'Banned User',
            'global_role' => 'user',
            'status' => 'banned',
        ]);

        $bannedToken = app(JwtTokenService::class)->issue($banned)['token'];

        $this->withHeader('Authorization', 'Bearer ' . $bannedToken)
            ->postJson('/api/extensions/cams/profile/update', ['displayName' => 'Hacked'])
            ->assertStatus(401);

        $active = User::create([
            'email' => 'testuser@modular-os.internal',
            'password' => Hash::make('secret12345'),
            'display_name' => 'Active User',
            'global_role' => 'user',
            'status' => 'active',
        ]);

        $activeToken = app(JwtTokenService::class)->issue($active)['token'];

        $this->withHeader('Authorization', 'Bearer ' . $activeToken)
            ->postJson('/api/extensions/cams/profile/update', [
                'avatar' => 'javascript:alert(1)',
            ])
            ->assertStatus(422);

        $banned->delete();
        $active->delete();
    }

    public function test_httponly_cookie_auth_csrf_guard_and_refresh_reuse_detection(): void
    {
        $user = User::create([
            'email' => 'testuser@modular-os.internal',
            'password' => Hash::make('secret12345'),
            'display_name' => 'Cookie Tester',
            'global_role' => 'user',
            'status' => 'active',
        ]);

        $loginRes = $this->postJson('/api/extensions/cams/login', [
            'email' => 'testuser@modular-os.internal',
            'password' => 'secret12345',
        ])->assertStatus(200);

        $accessCookie = collect($loginRes->headers->getCookies())
            ->first(fn($c) => $c->getName() === 'mos_access_token');
        $refreshCookie = collect($loginRes->headers->getCookies())
            ->first(fn($c) => $c->getName() === 'mos_refresh_token');

        $this->assertNotNull($accessCookie);
        $this->assertNotNull($refreshCookie);
        $this->assertTrue($accessCookie->isHttpOnly());
        $this->assertTrue($refreshCookie->isHttpOnly());

        // Access cookie works without Authorization header
        $this->call('GET', '/api/extensions/cams/me', [], ['mos_access_token' => $accessCookie->getValue()], [], ['HTTP_ACCEPT' => 'application/json'])
            ->assertStatus(200)
            ->assertJsonPath('user.email', 'testuser@modular-os.internal');

        // Cookie mutation without X-Requested-With / Origin fails CSRF check
        $this->call('POST', '/api/extensions/cams/profile/update', ['displayName' => 'NoCsrf'], ['mos_access_token' => $accessCookie->getValue()], [], ['HTTP_ACCEPT' => 'application/json'])
            ->assertStatus(403)
            ->assertJson(['error_code' => 'CSRF_CHECK_FAILED']);

        // With X-Requested-With succeeds
        $this->call('POST', '/api/extensions/cams/profile/update', ['displayName' => 'WithCsrf'], ['mos_access_token' => $accessCookie->getValue()], [], [
            'HTTP_ACCEPT' => 'application/json',
            'HTTP_X_REQUESTED_WITH' => 'XMLHttpRequest',
        ])->assertStatus(200);

        // Refresh rotates token cleanly
        $refreshRes = $this->call('POST', '/api/extensions/cams/refresh', [], ['mos_refresh_token' => $refreshCookie->getValue()], [], [
            'HTTP_ACCEPT' => 'application/json',
            'HTTP_X_REQUESTED_WITH' => 'XMLHttpRequest',
        ])->assertStatus(200);

        $newRefresh = collect($refreshRes->headers->getCookies())
            ->first(fn($c) => $c->getName() === 'mos_refresh_token');
        $this->assertNotNull($newRefresh);
        $this->assertNotSame($refreshCookie->getValue(), $newRefresh->getValue());

        // Replaying old refresh token fails AND revokes the new token family
        $this->call('POST', '/api/extensions/cams/refresh', [], ['mos_refresh_token' => $refreshCookie->getValue()], [], [
            'HTTP_ACCEPT' => 'application/json',
            'HTTP_X_REQUESTED_WITH' => 'XMLHttpRequest',
        ])->assertStatus(401)
            ->assertJson(['error_code' => 'INVALID_REFRESH_TOKEN']);

        $this->call('POST', '/api/extensions/cams/refresh', [], ['mos_refresh_token' => $newRefresh->getValue()], [], [
            'HTTP_ACCEPT' => 'application/json',
            'HTTP_X_REQUESTED_WITH' => 'XMLHttpRequest',
        ])->assertStatus(401);

        $user->delete();
    }

    public function test_change_password_validates_current_revokes_old_sessions_and_reissues_cookies(): void
    {
        $user = User::create([
            'email' => 'testuser@modular-os.internal',
            'password' => Hash::make('OldStrongPass123!'),
            'display_name' => 'Password Tester',
            'global_role' => 'user',
            'status' => 'active',
        ]);

        $oldToken = app(JwtTokenService::class)->issue($user)['token'];

        // Wrong current password
        $this->withHeader('Authorization', 'Bearer ' . $oldToken)
            ->postJson('/api/extensions/cams/password', [
                'current_password' => 'WrongPass123!',
                'new_password' => 'NewStrongPass456!',
                'new_password_confirmation' => 'NewStrongPass456!',
            ])
            ->assertStatus(422);

        // Short password / missing confirmation
        $this->withHeader('Authorization', 'Bearer ' . $oldToken)
            ->postJson('/api/extensions/cams/password', [
                'current_password' => 'OldStrongPass123!',
                'new_password' => 'short',
            ])
            ->assertStatus(422);

        // Valid change revokes old token and issues fresh HttpOnly cookies
        $res = $this->withHeader('Authorization', 'Bearer ' . $oldToken)
            ->postJson('/api/extensions/cams/password', [
                'current_password' => 'OldStrongPass123!',
                'new_password' => 'NewStrongPass456!',
                'new_password_confirmation' => 'NewStrongPass456!',
            ])
            ->assertStatus(200)
            ->assertJson(['success' => true]);

        $newAccess = collect($res->headers->getCookies())->first(fn($c) => $c->getName() === 'mos_access_token');
        $newRefresh = collect($res->headers->getCookies())->first(fn($c) => $c->getName() === 'mos_refresh_token');
        $this->assertNotNull($newAccess);
        $this->assertNotNull($newRefresh);
        $this->assertTrue($newAccess->isHttpOnly());
        $this->assertTrue($newRefresh->isHttpOnly());

        // Old access token is revoked
        $this->withHeader('Authorization', 'Bearer ' . $oldToken)
            ->getJson('/api/extensions/cams/me')
            ->assertStatus(401);

        // Newly issued access cookie stays valid
        $this->call('GET', '/api/extensions/cams/me', [], ['mos_access_token' => $newAccess->getValue()], [], ['HTTP_ACCEPT' => 'application/json'])
            ->assertStatus(200)
            ->assertJsonPath('user.email', 'testuser@modular-os.internal');

        // Old password fails, new password succeeds
        $this->flushHeaders();
        $this->postJson('/api/extensions/cams/login', [
            'email' => 'testuser@modular-os.internal',
            'password' => 'OldStrongPass123!',
        ])->assertStatus(401);

        $this->postJson('/api/extensions/cams/login', [
            'email' => 'testuser@modular-os.internal',
            'password' => 'NewStrongPass456!',
        ])->assertStatus(200);

        $user->delete();
    }

    public function test_logout_with_only_refresh_cookie_enforces_csrf_and_revokes_family(): void
    {
        $user = User::create([
            'email' => 'testuser@modular-os.internal',
            'password' => Hash::make('OldStrongPass123!'),
            'display_name' => 'Refresh Only Tester',
            'global_role' => 'user',
            'status' => 'active',
        ]);

        try {
            $refresh = app(JwtTokenService::class)->issueRefreshToken($user, null, '127.0.0.1');

            // Without CSRF header/origin -> 403
            $this->call(
                'POST',
                '/api/extensions/cams/logout',
                [],
                ['mos_refresh_token' => $refresh['token']],
                [],
                ['HTTP_ACCEPT' => 'application/json']
            )->assertStatus(403)
                ->assertJson(['error_code' => 'CSRF_CHECK_FAILED']);

            // With CSRF header and NO access token -> 200 and refresh family revoked
            $logout = $this->call(
                'POST',
                '/api/extensions/cams/logout',
                [],
                ['mos_refresh_token' => $refresh['token']],
                [],
                ['HTTP_ACCEPT' => 'application/json', 'HTTP_X_REQUESTED_WITH' => 'XMLHttpRequest']
            );
            $logout->assertStatus(200);

            // Subsequent refresh MUST fail with 401
            $this->call(
                'POST',
                '/api/extensions/cams/refresh',
                [],
                ['mos_refresh_token' => $refresh['token']],
                [],
                ['HTTP_ACCEPT' => 'application/json', 'HTTP_X_REQUESTED_WITH' => 'XMLHttpRequest']
            )->assertStatus(401);
        } finally {
            $user->delete();
        }
    }

    public function test_update_profile_publishes_user_scoped_event(): void
    {
        $user = User::create([
            'email' => 'testuser@modular-os.internal',
            'password' => Hash::make('OldStrongPass123!'),
            'display_name' => 'Scoped Tester',
            'global_role' => 'super_admin',
            'status' => 'active',
        ]);

        try {
            $token = app(JwtTokenService::class)->issue($user)['token'];
            $this->withHeader('Authorization', 'Bearer ' . $token)
                ->postJson('/api/extensions/cams/profile/update', ['displayName' => 'Scoped Updated'])
                ->assertStatus(200);

            $recent = app(\App\Services\EventBusService::class)->getRecentEvents(10);
            $ev = collect($recent)->firstWhere('event', 'USER_PROFILE_UPDATED');
            $this->assertNotNull($ev);
            $this->assertSame('user', $ev['scope']);
            $this->assertSame($user->id, $ev['target_user_id']);
        } finally {
            $user->delete();
        }
    }
}
