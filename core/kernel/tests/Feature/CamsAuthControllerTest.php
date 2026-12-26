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
                'message' => 'Email hoặc mật khẩu không chính xác.',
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

        $response->assertStatus(200)
            ->assertJson([
                'success' => true,
                'expires_in' => 28800,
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
        $this->assertEquals(28800, $decoded->exp - $decoded->iat);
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
}
