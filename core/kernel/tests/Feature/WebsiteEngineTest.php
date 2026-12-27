<?php

namespace Tests\Feature;

use App\Models\AuditLog;
use App\Models\SiteSetting;
use App\Models\User;
use App\Models\UserNotification;
use App\Services\JwtTokenService;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

class WebsiteEngineTest extends TestCase
{
    protected ?User $superAdmin = null;
    protected ?User $otherUser = null;
    protected ?User $createdUser = null;
    protected string $adminToken = '';
    protected string $otherToken = '';
    protected array $originalSite = [];

    protected function setUp(): void
    {
        parent::setUp();
        config()->set('modular.jwt.secret', 'testing_modular_os_cams_jwt_secret_key_2026_32bytes');
        $this->originalSite = SiteSetting::getConfig();

        User::whereIn('email', [
            'we-admin@modular-os.internal',
            'we-other@modular-os.internal',
            'we-new@modular-os.internal',
        ])->delete();

        $this->superAdmin = User::create([
            'email' => 'we-admin@modular-os.internal',
            'password' => Hash::make('AdminPass123!'),
            'display_name' => 'WE Admin',
            'global_role' => 'super_admin',
            'status' => 'active',
        ]);

        $this->otherUser = User::create([
            'email' => 'we-other@modular-os.internal',
            'password' => Hash::make('UserPass123!'),
            'display_name' => 'WE User',
            'global_role' => 'user',
            'status' => 'active',
        ]);

        $jwt = app(JwtTokenService::class);
        $this->adminToken = $jwt->issue($this->superAdmin)['token'];
        $this->otherToken = $jwt->issue($this->otherUser)['token'];
    }

    protected function tearDown(): void
    {
        if ($this->superAdmin) {
            UserNotification::where('user_id', $this->superAdmin->id)->delete();
            $this->superAdmin->delete();
        }
        if ($this->otherUser) {
            UserNotification::where('user_id', $this->otherUser->id)->delete();
            $this->otherUser->delete();
        }
        if ($this->createdUser) {
            UserNotification::where('user_id', $this->createdUser->id)->delete();
            $this->createdUser->delete();
        }
        SiteSetting::setMany($this->originalSite);
        parent::tearDown();
    }

    public function test_users_rbac_crud_and_self_lockout_guard(): void
    {
        $this->withHeader('Authorization', 'Bearer ' . $this->otherToken)
            ->getJson('/api/admin/users')
            ->assertStatus(403);

        // Self-demotion / self-delete blocked
        $this->withHeader('Authorization', 'Bearer ' . $this->adminToken)
            ->putJson("/api/admin/users/{$this->superAdmin->id}", ['global_role' => 'user'])
            ->assertStatus(422)
            ->assertJson(['error_code' => 'SELF_LOCKOUT_PREVENTED']);

        $this->withHeader('Authorization', 'Bearer ' . $this->adminToken)
            ->deleteJson("/api/admin/users/{$this->superAdmin->id}")
            ->assertStatus(422)
            ->assertJson(['error_code' => 'SELF_LOCKOUT_PREVENTED']);

        $this->withHeader('Authorization', 'Bearer ' . $this->adminToken)
            ->postJson('/api/admin/users', [
                'email' => 'WE-ADMIN@modular-os.internal',
                'password' => 'StrongPass123!',
                'display_name' => 'Duplicate Uppercase',
                'global_role' => 'user',
            ])
            ->assertStatus(422);

        $this->withHeader('Authorization', 'Bearer ' . $this->adminToken)
            ->postJson('/api/admin/users', [
                'email' => 'we-short@modular-os.internal',
                'password' => 'Short123',
                'display_name' => 'Short Pass',
                'global_role' => 'user',
            ])
            ->assertStatus(422);

        // Create -> Update -> Delete user
        $createRes = $this->withHeader('Authorization', 'Bearer ' . $this->adminToken)
            ->postJson('/api/admin/users', [
                'email' => 'we-new@modular-os.internal',
                'password' => 'StrongPass123!',
                'display_name' => 'WE New',
                'global_role' => 'admin',
            ])
            ->assertStatus(201)
            ->assertJsonPath('user.global_role', 'admin');

        $newId = $createRes->json('user.id');
        $this->createdUser = User::find($newId);

        $this->withHeader('Authorization', 'Bearer ' . $this->adminToken)
            ->putJson("/api/admin/users/{$newId}", ['status' => 'banned'])
            ->assertStatus(200)
            ->assertJsonPath('user.status', 'banned');

        $this->withHeader('Authorization', 'Bearer ' . $this->adminToken)
            ->deleteJson("/api/admin/users/{$newId}")
            ->assertStatus(200);
        $this->createdUser = null;

        $actions = AuditLog::where('target_id', (string) $newId)->pluck('action')->all();
        $this->assertContains('user.created', $actions);
        $this->assertContains('user.updated', $actions);
        $this->assertContains('user.deleted', $actions);
    }

    public function test_site_settings_persist_and_appear_in_bootstrap(): void
    {
        $this->withHeader('Authorization', 'Bearer ' . $this->adminToken)
            ->putJson('/api/admin/site-settings', [
                'site_name' => 'Acme Portal',
                'site_tagline' => 'Testing site settings',
                'maintenance_mode' => true,
                'public_nav' => [
                    ['label' => 'Emitter', 'module_id' => 'starter-emitter'],
                ],
            ])
            ->assertStatus(200)
            ->assertJsonPath('site.site_name', 'Acme Portal')
            ->assertJsonPath('site.maintenance_mode', true);

        $this->getJson('/api/bootstrap')
            ->assertStatus(200)
            ->assertJsonPath('site.site_name', 'Acme Portal')
            ->assertJsonPath('site.public_nav.0.module_id', 'starter-emitter');
    }

    public function test_per_user_notifications_persistence_and_idor_guard(): void
    {
        // Targeted notification for superAdmin only
        $sendRes = $this->withHeader('Authorization', 'Bearer ' . $this->adminToken)
            ->postJson('/api/extensions/notifications/send', [
                'title' => 'Admin Only',
                'message' => 'Private alert',
                'type' => 'warning',
                'target_user_id' => $this->superAdmin->id,
            ])
            ->assertStatus(201)
            ->assertJsonPath('delivered_count', 1);

        $notifId = $sendRes->json('notification.id');

        // Other user sees 0 unread and gets 404 trying to mark superAdmin's notification read (IDOR guard)
        $this->withHeader('Authorization', 'Bearer ' . $this->otherToken)
            ->getJson('/api/extensions/notifications')
            ->assertStatus(200)
            ->assertJsonPath('unread_count', 0);

        $this->withHeader('Authorization', 'Bearer ' . $this->otherToken)
            ->postJson("/api/extensions/notifications/{$notifId}/read")
            ->assertStatus(404);

        // Owner sees 1 unread, marks read -> 0 unread
        $this->withHeader('Authorization', 'Bearer ' . $this->adminToken)
            ->getJson('/api/extensions/notifications')
            ->assertStatus(200)
            ->assertJsonPath('unread_count', 1);

        $this->withHeader('Authorization', 'Bearer ' . $this->adminToken)
            ->postJson("/api/extensions/notifications/{$notifId}/read")
            ->assertStatus(200);

        $this->withHeader('Authorization', 'Bearer ' . $this->adminToken)
            ->getJson('/api/extensions/notifications')
            ->assertStatus(200)
            ->assertJsonPath('unread_count', 0);
    }

    public function test_demoting_or_banning_user_immediately_revokes_existing_jwt(): void
    {
        // Confirm otherToken is currently valid
        $this->withHeader('Authorization', 'Bearer ' . $this->otherToken)
            ->getJson('/api/extensions/cams/me')
            ->assertStatus(200);

        // Banning user immediately revokes their active JWT (even if later re-activated)
        $this->withHeader('Authorization', 'Bearer ' . $this->adminToken)
            ->putJson("/api/admin/users/{$this->otherUser->id}", ['status' => 'banned'])
            ->assertStatus(200);

        $this->withHeader('Authorization', 'Bearer ' . $this->otherToken)
            ->getJson('/api/extensions/cams/me')
            ->assertStatus(401);

        $this->withHeader('Authorization', 'Bearer ' . $this->adminToken)
            ->putJson("/api/admin/users/{$this->otherUser->id}", ['status' => 'active'])
            ->assertStatus(200);

        // Old token issued before ban must remain permanently rejected
        $this->withHeader('Authorization', 'Bearer ' . $this->otherToken)
            ->getJson('/api/extensions/cams/me')
            ->assertStatus(401);
    }
}
