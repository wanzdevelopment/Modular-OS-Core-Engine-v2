<?php

namespace Database\Seeders;

use App\Models\ExtensionRegistry;
use App\Models\ModuleRegistry;
use App\Models\User;
use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\Hash;

class DatabaseSeeder extends Seeder
{
    public function run(): void
    {
        // 1. Seed Super Admin ONLY when an explicit password is configured
        $adminEmail = (string) config('modular.cams.superadmin_email', 'admin@modular-os.internal');
        $adminPassword = (string) config('modular.cams.superadmin_password', '');

        if ($adminPassword !== '') {
            User::updateOrCreate(
                ['email' => $adminEmail],
                [
                    'password' => Hash::make($adminPassword),
                    'display_name' => 'System Administrator',
                    'avatar' => null,
                    'global_role' => 'super_admin',
                    'status' => 'active',
                ]
            );
        }

        // 2. Seed the 2 canonical v2 Anti-Mesh starter modules
        $emitterSecret = (string) (env('STARTER_EMITTER_SECRET') ?: ('mos_' . bin2hex(random_bytes(24))));
        $emitterPreview = substr($emitterSecret, 0, 8) . '...' . substr($emitterSecret, -4);

        ModuleRegistry::updateOrCreate(
            ['module_id' => 'starter-emitter'],
            [
                'name' => 'Starter Emitter (BFF + HMAC)',
                'frontend_type' => 'iframe',
                'remote_entry_url' => '/modules/starter-emitter/index.html',
                'backend_url' => 'http://starter-emitter-api:4101',
                'health_url' => 'http://starter-emitter-api:4101/health',
                'secret_key_encrypted' => $emitterSecret,
                'secret_key_preview' => $emitterPreview,
                'is_active' => true,
                'is_default_home' => false,
                'requires_auth' => false,
                'allowed_events' => ['STARTER_MESSAGE_SENT'],
                'allowed_scopes' => ['public'],
            ]
        );

        ModuleRegistry::updateOrCreate(
            ['module_id' => 'starter-listener'],
            [
                'name' => 'Starter Listener (Sandboxed Iframe)',
                'frontend_type' => 'iframe',
                'remote_entry_url' => '/modules/starter-listener/index.html',
                'is_active' => true,
                'is_default_home' => false,
                'requires_auth' => false,
                'allowed_events' => [],
                'allowed_scopes' => [],
            ]
        );

        // 3. Seed core extensions
        ExtensionRegistry::updateOrCreate(
            ['identifier' => 'cams'],
            ['name' => 'Core Account Management System', 'slot' => 'global-overlay', 'is_active' => true]
        );

        ExtensionRegistry::updateOrCreate(
            ['identifier' => 'notification-center'],
            ['name' => 'Notification Center', 'slot' => 'header-right', 'is_active' => true]
        );

        ModuleRegistry::syncAllRoutes();
    }
}
