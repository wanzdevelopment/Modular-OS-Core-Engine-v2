<?php

use App\Models\ModuleRegistry;
use App\Models\User;
use App\Services\JwtTokenService;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Hash;

Artisan::command('modular:health', function () {
    $this->info('Modular-OS Microkernel is operational.');
})->purpose('Kiểm tra trạng thái Microkernel CLI');

Artisan::command('cams:create-admin {email} {--name=Super Admin} {--password=} {--reset}', function () {
    $email = strtolower(trim((string) $this->argument('email')));
    if (!filter_var($email, FILTER_VALIDATE_EMAIL)) {
        $this->error('Invalid email address.');
        return 1;
    }

    $password = (string) ($this->option('password') ?: $this->secret('Password (min 10 chars)'));
    if (strlen($password) < 10) {
        $this->error('Password must be at least 10 characters.');
        return 1;
    }

    $name = trim((string) $this->option('name'));
    $existing = User::where('email', $email)->first();

    if ($existing) {
        if (!$this->option('reset')) {
            $this->error("User [{$email}] already exists. Pass --reset to update password and promote to super_admin.");
            return 1;
        }

        $existing->password = Hash::make($password);
        if ($name !== '') {
            $existing->display_name = $name;
        }
        $existing->global_role = 'super_admin';
        $existing->status = 'active';
        $existing->save();

        app(JwtTokenService::class)->revokeAllForUser($existing->id);
        $this->info("Updated super_admin [{$email}] and revoked existing sessions.");
        return 0;
    }

    User::create([
        'email' => $email,
        'password' => Hash::make($password),
        'display_name' => $name !== '' ? $name : 'Super Admin',
        'avatar' => null,
        'global_role' => 'super_admin',
        'status' => 'active',
    ]);

    $this->info("Created super_admin [{$email}].");
    return 0;
})->purpose('Create or reset a CAMS super_admin account for production deployments');

Artisan::command('modules:sync-redis', function () {
    ModuleRegistry::syncAllRoutes();
    $count = ModuleRegistry::count();
    $this->info("Synced {$count} module route/access entries to Redis.");
    return 0;
})->purpose('Rebuild module:backend:* and module:access:* Redis keys from MySQL registry');

