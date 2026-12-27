<?php

namespace Tests\Feature;

use App\Models\ModuleRegistry;
use App\Models\User;
use App\Services\JwtTokenService;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Redis;
use Tests\TestCase;

class ConsoleCommandsTest extends TestCase
{
    private string $email = 'cli-superadmin@modular-os.internal';

    protected function setUp(): void
    {
        parent::setUp();
        config()->set('modular.jwt.secret', 'testing_modular_os_cams_jwt_secret_key_2026_32bytes');
        User::where('email', $this->email)->delete();
    }

    protected function tearDown(): void
    {
        User::where('email', $this->email)->delete();
        parent::tearDown();
    }

    public function test_cams_create_admin_validation_create_and_reset_revokes_sessions(): void
    {
        $this->artisan('cams:create-admin', [
            'email' => 'not-an-email',
            '--password' => 'ValidStrongPass123!',
        ])->assertExitCode(1);

        $this->artisan('cams:create-admin', [
            'email' => $this->email,
            '--password' => 'short',
        ])->assertExitCode(1);

        $this->artisan('cams:create-admin', [
            'email' => $this->email,
            '--name' => 'CLI Admin',
            '--password' => 'InitialStrongPass123!',
        ])->assertExitCode(0);

        $user = User::where('email', $this->email)->first();
        $this->assertNotNull($user);
        $this->assertSame('super_admin', $user->global_role);
        $this->assertSame('active', $user->status);
        $this->assertTrue(Hash::check('InitialStrongPass123!', $user->password));

        // Duplicate without --reset must fail
        $this->artisan('cams:create-admin', [
            'email' => $this->email,
            '--password' => 'AnotherStrongPass456!',
        ])->assertExitCode(1);

        // Issue a JWT before reset
        $jwt = app(JwtTokenService::class);
        $oldToken = $jwt->issue($user)['token'];
        $this->assertNotNull($jwt->resolveActiveUser($oldToken));

        // Reset updates password AND revokes old JWT immediately
        $this->artisan('cams:create-admin', [
            'email' => $this->email,
            '--name' => 'CLI Admin Reset',
            '--password' => 'ResetStrongPass456!',
            '--reset' => true,
        ])->assertExitCode(0);

        $user->refresh();
        $this->assertSame('CLI Admin Reset', $user->display_name);
        $this->assertTrue(Hash::check('ResetStrongPass456!', $user->password));
        $this->assertNull($jwt->resolveActiveUser($oldToken));
    }

    public function test_modules_sync_redis_restores_deleted_access_key(): void
    {
        $moduleId = 'cli-sync-test-' . time();
        $module = ModuleRegistry::create([
            'module_id' => $moduleId,
            'name' => 'CLI Sync Test',
            'frontend_type' => 'iframe',
            'remote_entry_url' => "/modules/{$moduleId}/index.html",
            'secret_key_encrypted' => 'mos_cli_sync_secret_1234567890',
            'secret_key_preview' => 'mos_cli_...7890',
            'is_active' => true,
            'requires_auth' => true,
        ]);

        try {
            $key = ModuleRegistry::ACCESS_REDIS_PREFIX . $moduleId;
            Redis::del($key);
            $this->assertNull(Redis::get($key));

            $this->artisan('modules:sync-redis')->assertExitCode(0);

            $raw = Redis::get($key);
            $this->assertNotNull($raw);
            $decoded = json_decode((string) $raw, true);
            $this->assertTrue($decoded['active']);
            $this->assertTrue($decoded['requires_auth']);
        } finally {
            $module->delete();
        }
    }
}
