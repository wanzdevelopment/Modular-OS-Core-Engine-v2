<?php

namespace Tests\Feature;

use App\Models\ExtensionRegistry;
use App\Models\ModuleRegistry;
use App\Models\User;
use App\Services\JwtTokenService;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

class CoreAdminControllerTest extends TestCase
{
    protected ?User $superAdmin = null;
    protected ?User $regularUser = null;
    protected string $adminToken = '';
    protected string $userToken = '';

    protected function setUp(): void
    {
        parent::setUp();
        config()->set('modular.jwt.secret', 'testing_modular_os_cams_jwt_secret_key_2026_32bytes');
        config()->set('modular.security.allowed_module_origins', ['https://trusted.modular-os.test']);

        User::whereIn('email', ['test-superadmin@modular-os.internal', 'test-user@modular-os.internal'])->delete();

        $this->superAdmin = User::create([
            'email' => 'test-superadmin@modular-os.internal',
            'password' => Hash::make('SuperStrongPass123!'),
            'display_name' => 'Super Admin Test',
            'global_role' => 'super_admin',
            'status' => 'active',
        ]);

        $this->regularUser = User::create([
            'email' => 'test-user@modular-os.internal',
            'password' => Hash::make('RegularPass123!'),
            'display_name' => 'Regular User Test',
            'global_role' => 'user',
            'status' => 'active',
        ]);

        $jwt = app(JwtTokenService::class);
        $this->adminToken = $jwt->issue($this->superAdmin)['token'];
        $this->userToken = $jwt->issue($this->regularUser)['token'];
    }

    protected function tearDown(): void
    {
        $this->superAdmin?->delete();
        $this->regularUser?->delete();
        parent::tearDown();
    }

    private function adminHeaders(): array
    {
        return ['Authorization' => 'Bearer ' . $this->adminToken];
    }

    public function test_admin_routes_require_authentication_and_super_admin_role(): void
    {
        $this->getJson('/api/admin/modules')->assertStatus(401);

        $this->withHeader('Authorization', 'Bearer ' . $this->userToken)
            ->getJson('/api/admin/modules')
            ->assertStatus(403)
            ->assertJson(['error_code' => 'INSUFFICIENT_ROLE']);
    }

    public function test_list_modules_never_exposes_plaintext_or_encrypted_secrets(): void
    {
        $moduleId = 'secret-hide-test-' . time();
        ModuleRegistry::create([
            'module_id' => $moduleId,
            'name' => 'Hidden Secret Module',
            'frontend_type' => 'iframe',
            'remote_entry_url' => '/modules/hidden/index.html',
            'secret_key_encrypted' => 'mos_super_secret_should_never_leak_123456',
            'secret_key_preview' => 'mos_supe...3456',
            'is_active' => true,
        ]);

        $response = $this->withHeaders($this->adminHeaders())
            ->getJson('/api/admin/modules')
            ->assertStatus(200);

        $listed = collect($response->json('modules'))->firstWhere('module_id', $moduleId);
        $this->assertNotNull($listed);
        $this->assertArrayNotHasKey('secret_key', $listed);
        $this->assertArrayNotHasKey('secret_key_hash', $listed);
        $this->assertArrayNotHasKey('secret_key_encrypted', $listed);
        $this->assertSame('mos_supe...3456', $listed['secret_key_preview']);
        $this->assertTrue($listed['has_secret']);

        ModuleRegistry::where('module_id', $moduleId)->delete();
    }

    public function test_store_module_issues_secret_once_and_validates_entry_url(): void
    {
        $moduleId = 'test-crud-module-' . time();

        // Reject javascript: XSS scheme
        $this->withHeaders($this->adminHeaders())
            ->postJson('/api/admin/modules', [
                'module_id' => $moduleId,
                'name' => 'Bad URL Module',
                'frontend_type' => 'iframe',
                'remote_entry_url' => 'javascript:alert(1)',
            ])
            ->assertStatus(422);

        // Reject untrusted external origin
        $this->withHeaders($this->adminHeaders())
            ->postJson('/api/admin/modules', [
                'module_id' => $moduleId,
                'name' => 'Untrusted Origin Module',
                'frontend_type' => 'iframe',
                'remote_entry_url' => 'https://evil.example.com/index.html',
            ])
            ->assertStatus(422);

        // Accept safe /modules/... path and auto-generate secret
        $response = $this->withHeaders($this->adminHeaders())
            ->postJson('/api/admin/modules', [
                'module_id' => $moduleId,
                'name' => 'Test CRUD Module',
                'frontend_type' => 'iframe',
                'remote_entry_url' => '/modules/test-crud/index.html',
                'requires_auth' => false,
                'is_active' => true,
            ]);

        $response->assertStatus(201)
            ->assertJson([
                'success' => true,
                'module' => [
                    'module_id' => $moduleId,
                    'name' => 'Test CRUD Module',
                    'has_secret' => true,
                ],
            ]);

        $this->assertStringStartsWith('mos_', (string) $response->json('issued_secret'));
        $this->assertArrayNotHasKey('secret_key', $response->json('module'));
        $this->assertArrayNotHasKey('secret_key_encrypted', $response->json('module'));

        $createdId = $response->json('module.id');
        $this->withHeaders($this->adminHeaders())
            ->putJson("/api/admin/modules/{$createdId}", [
                'allowed_events' => ['DEMO_PING', 'DEMO_*'],
                'allowed_scopes' => ['public', 'user'],
            ])
            ->assertStatus(200)
            ->assertJsonPath('module.allowed_events', ['DEMO_PING', 'DEMO_*'])
            ->assertJsonPath('module.allowed_scopes', ['public', 'user']);

        ModuleRegistry::where('module_id', $moduleId)->delete();
    }

    public function test_rotate_secret_updates_preview_and_returns_new_secret(): void
    {
        $module = ModuleRegistry::create([
            'module_id' => 'rotate-test-' . time(),
            'name' => 'Rotate Module',
            'frontend_type' => 'iframe',
            'remote_entry_url' => '/modules/rotate/index.html',
            'secret_key_encrypted' => 'mos_old_secret_value_1234567890',
            'secret_key_preview' => 'mos_old_...7890',
            'is_active' => true,
        ]);

        $response = $this->withHeaders($this->adminHeaders())
            ->postJson("/api/admin/modules/{$module->id}/rotate-secret")
            ->assertStatus(200);

        $newSecret = $response->json('issued_secret');
        $this->assertNotEmpty($newSecret);
        $this->assertNotSame('mos_old_secret_value_1234567890', $newSecret);
        $this->assertNotSame('mos_old_...7890', $response->json('module.secret_key_preview'));

        $module->delete();
    }

    public function test_toggle_and_default_home_module(): void
    {
        $module = ModuleRegistry::create([
            'module_id' => 'toggle-test-module-' . time(),
            'name' => 'Toggle Module',
            'frontend_type' => 'iframe',
            'remote_entry_url' => '/modules/toggle/index.html',
            'secret_key_encrypted' => 'mos_toggle_secret_1234567890',
            'secret_key_preview' => 'mos_togg...7890',
            'is_active' => true,
            'is_default_home' => false,
        ]);

        $this->withHeaders($this->adminHeaders())
            ->putJson("/api/admin/modules/{$module->id}/toggle")
            ->assertStatus(200)
            ->assertJsonPath('module.is_active', false);

        $this->withHeaders($this->adminHeaders())
            ->putJson("/api/admin/modules/{$module->id}/toggle")
            ->assertStatus(200)
            ->assertJsonPath('module.is_active', true);

        $this->withHeaders($this->adminHeaders())
            ->putJson("/api/admin/modules/{$module->id}/set-home")
            ->assertStatus(200)
            ->assertJsonPath('module.is_default_home', true);

        $this->withHeaders($this->adminHeaders())
            ->putJson("/api/admin/modules/{$module->id}/unset-home")
            ->assertStatus(200)
            ->assertJsonPath('module.is_default_home', false);

        $module->delete();
    }

    public function test_list_and_toggle_extension_and_event_logs(): void
    {
        $ext = ExtensionRegistry::firstOrCreate(
            ['identifier' => 'test-ext'],
            ['name' => 'Test Extension', 'is_active' => true]
        );

        $this->withHeaders($this->adminHeaders())
            ->getJson('/api/admin/extensions')
            ->assertStatus(200)
            ->assertJsonStructure(['success', 'extensions']);

        $this->withHeaders($this->adminHeaders())
            ->putJson("/api/admin/extensions/{$ext->id}/toggle")
            ->assertStatus(200);

        $this->getJson('/api/bootstrap')
            ->assertStatus(200)
            ->assertJsonStructure(['success', 'modules', 'default_home', 'extensions']);

        $this->withHeaders($this->adminHeaders())
            ->getJson('/api/admin/event-bus/logs')
            ->assertStatus(200)
            ->assertJsonStructure(['success', 'logs']);

        $ext->delete();
    }

    public function test_cams_extension_cannot_be_disabled_or_deleted(): void
    {
        $cams = ExtensionRegistry::firstOrCreate(
            ['identifier' => 'cams'],
            ['name' => 'Core Account Management System', 'is_active' => true]
        );
        if (!$cams->is_active) {
            $cams->is_active = true;
            $cams->save();
        }

        $this->withHeaders($this->adminHeaders())
            ->putJson("/api/admin/extensions/{$cams->id}/toggle")
            ->assertStatus(422)
            ->assertJson(['error_code' => 'PROTECTED_EXTENSION']);

        $this->withHeaders($this->adminHeaders())
            ->deleteJson("/api/admin/extensions/{$cams->id}")
            ->assertStatus(422)
            ->assertJson(['error_code' => 'PROTECTED_EXTENSION']);
    }

    public function test_import_manifest_ssrf_guard_health_probe_and_audit_logs(): void
    {
        $moduleId = 'manifest-demo-' . time();

        try {
            // SSRF-unsafe backend/health URLs must be rejected
            foreach (['http://169.254.169.254/latest/meta-data', 'http://redis-broker:6379', 'http://127.0.0.1:8000'] as $badUrl) {
                $this->withHeaders($this->adminHeaders())
                    ->postJson('/api/admin/modules/import-manifest', [
                        'module_id' => $moduleId,
                        'name' => 'SSRF Attempt',
                        'remote_entry_url' => "/modules/{$moduleId}/index.html",
                        'backend_url' => $badUrl,
                    ])
                    ->assertStatus(422);
            }

            // First import creates module with issued_secret and maps events.emits -> allowed_events
            $createRes = $this->withHeaders($this->adminHeaders())
                ->postJson('/api/admin/modules/import-manifest', [
                    'module_id' => $moduleId,
                    'name' => 'Manifest Demo',
                    'frontend_type' => 'iframe',
                    'remote_entry_url' => "/modules/{$moduleId}/index.html",
                    'backend_url' => 'http://demo-api:4105',
                    'events' => ['emits' => ['DEMO_CREATED']],
                ])
                ->assertStatus(201)
                ->assertJsonPath('action', 'created')
                ->assertJsonPath('module.allowed_events', ['DEMO_CREATED'])
                ->assertJsonPath('module.backend_url', 'http://demo-api:4105');

            $this->assertNotEmpty($createRes->json('issued_secret'));

            // Re-importing updates metadata without rotating/exposing secret
            $updateRes = $this->withHeaders($this->adminHeaders())
                ->postJson('/api/admin/modules/import-manifest', [
                    'module_id' => $moduleId,
                    'name' => 'Manifest Demo v2',
                    'frontend_type' => 'iframe',
                    'remote_entry_url' => "/modules/{$moduleId}/index.html",
                    'backend_url' => 'http://demo-api:4106',
                    'events' => ['emits' => ['DEMO_CREATED', 'DEMO_UPDATED']],
                ])
                ->assertStatus(200)
                ->assertJsonPath('action', 'updated')
                ->assertJsonPath('module.name', 'Manifest Demo v2')
                ->assertJsonPath('module.backend_url', 'http://demo-api:4106');

            $this->assertArrayNotHasKey('issued_secret', $updateRes->json());

            $this->withHeaders($this->adminHeaders())
                ->getJson('/api/admin/modules/health')
                ->assertStatus(200)
                ->assertJsonStructure(['success', 'probed_at', 'modules']);

            $auditRes = $this->withHeaders($this->adminHeaders())
                ->getJson('/api/admin/audit-logs')
                ->assertStatus(200)
                ->assertJsonStructure(['success', 'count', 'logs']);

            $actions = collect($auditRes->json('logs'))->pluck('action')->all();
            $this->assertContains('module.imported', $actions);
        } finally {
            ModuleRegistry::where('module_id', $moduleId)->delete();
        }
    }

    public function test_extension_slot_and_entry_url_validation_and_bootstrap(): void
    {
        $identifier = 'banner-ext-' . time();

        try {
            $this->withHeaders($this->adminHeaders())
                ->postJson('/api/admin/extensions', [
                    'identifier' => $identifier,
                    'name' => 'Bad Slot Ext',
                    'slot' => 'unknown-slot',
                ])
                ->assertStatus(422);

            $this->withHeaders($this->adminHeaders())
                ->postJson('/api/admin/extensions', [
                    'identifier' => $identifier,
                    'name' => 'XSS Ext',
                    'slot' => 'workspace-banner',
                    'entry_url' => 'javascript:alert(1)',
                ])
                ->assertStatus(422);

            $this->withHeaders($this->adminHeaders())
                ->postJson('/api/admin/extensions', [
                    'identifier' => $identifier,
                    'name' => 'Banner Ext',
                    'slot' => 'workspace-banner',
                    'entry_url' => '/modules/banner/widget.mjs',
                ])
                ->assertStatus(201)
                ->assertJsonPath('extension.slot', 'workspace-banner')
                ->assertJsonPath('extension.entry_url', '/modules/banner/widget.mjs');

            $boot = $this->getJson('/api/bootstrap')->assertStatus(200);
            $ext = collect($boot->json('extensions'))->firstWhere('identifier', $identifier);
            $this->assertNotNull($ext);
            $this->assertSame('workspace-banner', $ext['slot']);
            $this->assertSame('/modules/banner/widget.mjs', $ext['entry_url']);
        } finally {
            ExtensionRegistry::where('identifier', $identifier)->delete();
        }
    }

    public function test_bootstrap_and_health_hide_private_data_from_guests(): void
    {
        $privateMod = ModuleRegistry::create([
            'module_id' => 'private-vault-' . time(),
            'name' => 'Private Vault',
            'frontend_type' => 'iframe',
            'remote_entry_url' => '/modules/private-vault/index.html',
            'secret_key_encrypted' => 'mos_private_vault_secret_1234567890',
            'secret_key_preview' => 'mos_priv...7890',
            'requires_auth' => true,
            'is_active' => true,
            'is_default_home' => false,
        ]);

        try {
            // Save previous default home to restore cleanly
            $prevHome = ModuleRegistry::where('is_default_home', true)->first();
            if ($prevHome) {
                $prevHome->is_default_home = false;
                $prevHome->save();
            }
            $privateMod->is_default_home = true;
            $privateMod->save();

            // Guest /api/bootstrap hides requires_auth modules and strips default_home URL/frontend_type
            $guestBoot = $this->getJson('/api/bootstrap')->assertStatus(200);
            $this->assertNull(collect($guestBoot->json('modules'))->firstWhere('module_id', $privateMod->module_id));
            $guestHome = $guestBoot->json('default_home');
            $this->assertSame($privateMod->module_id, $guestHome['module_id']);
            $this->assertTrue($guestHome['requires_auth']);
            $this->assertArrayNotHasKey('remote_entry_url', $guestHome);
            $this->assertArrayNotHasKey('frontend_type', $guestHome);
            $this->assertNull(collect($guestBoot->json('extensions'))->firstWhere('identifier', 'notification-center'));

            // Guest /api/health omits checks/php_version
            $guestHealth = $this->getJson('/api/health')->assertStatus(200);
            $this->assertSame('ok', $guestHealth->json('status'));
            $this->assertArrayNotHasKey('checks', $guestHealth->json());

            // Regular user /api/health also omits checks
            $userHealth = $this->getJson('/api/health', ['Authorization' => 'Bearer ' . $this->userToken])
                ->assertStatus(200);
            $this->assertArrayNotHasKey('checks', $userHealth->json());

            // Authenticated /api/bootstrap includes private module and its remote_entry_url
            $authBoot = $this->getJson('/api/bootstrap', $this->adminHeaders())
                ->assertStatus(200);
            $authMod = collect($authBoot->json('modules'))->firstWhere('module_id', $privateMod->module_id);
            $this->assertNotNull($authMod);
            $this->assertSame('/modules/private-vault/index.html', $authMod['remote_entry_url']);

            // Super admin /api/health includes checks
            $adminHealth = $this->getJson('/api/health', $this->adminHeaders())
                ->assertStatus(200);
            $this->assertArrayHasKey('checks', $adminHealth->json());
            $this->assertSame('connected', $adminHealth->json('checks.database'));
            $this->assertContains($adminHealth->json('checks.database_driver'), ['mysql', 'mariadb', 'pgsql', 'sqlite']);
        } finally {
            if (isset($prevHome) && $prevHome) {
                $prevHome->is_default_home = true;
                $prevHome->save();
            }
            $privateMod->delete();
        }
    }

    public function test_admin_role_can_read_observability_but_cannot_modify_registry_or_users(): void
    {
        $email = 'test-operator@modular-os.internal';
        User::where('email', $email)->delete();
        $operator = User::create([
            'email' => $email,
            'password' => Hash::make('OperatorStrongPass123!'),
            'display_name' => 'Operator Test',
            'global_role' => 'admin',
            'status' => 'active',
        ]);

        try {
            $token = app(JwtTokenService::class)->issue($operator)['token'];
            $headers = ['Authorization' => 'Bearer ' . $token];

            $this->getJson('/api/admin/modules/health', $headers)->assertStatus(200);
            $this->getJson('/api/admin/event-bus/logs', $headers)->assertStatus(200);
            $this->getJson('/api/admin/audit-logs', $headers)->assertStatus(200);

            $this->getJson('/api/admin/modules', $headers)
                ->assertStatus(403)
                ->assertJson(['error_code' => 'INSUFFICIENT_ROLE']);
            $this->getJson('/api/admin/users', $headers)
                ->assertStatus(403)
                ->assertJson(['error_code' => 'INSUFFICIENT_ROLE']);
            $this->putJson('/api/admin/site-settings', ['site_name' => 'Nope'], $headers)
                ->assertStatus(403)
                ->assertJson(['error_code' => 'INSUFFICIENT_ROLE']);
        } finally {
            $operator->delete();
        }
    }

    public function test_inactive_module_cannot_be_default_home_on_store_or_update(): void
    {
        $modId = 'qa-home-guard-' . time();
        $this->postJson('/api/admin/modules', [
            'module_id' => $modId,
            'name' => 'QA Inactive Home',
            'frontend_type' => 'iframe',
            'remote_entry_url' => "/modules/{$modId}/index.html",
            'is_active' => false,
            'is_default_home' => true,
        ], $this->adminHeaders())->assertStatus(422);

        $created = $this->postJson('/api/admin/modules', [
            'module_id' => $modId,
            'name' => 'QA Active Home',
            'frontend_type' => 'iframe',
            'remote_entry_url' => "/modules/{$modId}/index.html",
            'is_active' => true,
            'is_default_home' => false,
        ], $this->adminHeaders())->assertStatus(201);
        $dbId = $created->json('module.id');

        try {
            $this->putJson("/api/admin/modules/{$dbId}/set-home", [], $this->adminHeaders())->assertStatus(200);
            $updated = $this->putJson("/api/admin/modules/{$dbId}", ['is_active' => false], $this->adminHeaders())
                ->assertStatus(200);
            $this->assertFalse($updated->json('module.is_active'));
            $this->assertFalse($updated->json('module.is_default_home'));
        } finally {
            ModuleRegistry::where('id', $dbId)->delete();
        }
    }
}
