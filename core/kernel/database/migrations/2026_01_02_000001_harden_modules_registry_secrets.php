<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Migration: Migrate module HMAC secrets to symmetric encrypted storage (secret_key_encrypted)
 * and masked display preview (secret_key_preview), removing plaintext secret_key values.
 */
return new class extends Migration
{
    public function up(): void
    {
        if (!Schema::hasTable('modules_registry')) {
            return;
        }

        Schema::table('modules_registry', function (Blueprint $table) {
            if (!Schema::hasColumn('modules_registry', 'secret_key_encrypted')) {
                $table->text('secret_key_encrypted')->nullable()->after('remote_entry_url');
            }
            if (!Schema::hasColumn('modules_registry', 'secret_key_preview')) {
                $table->string('secret_key_preview', 32)->nullable()->after('secret_key_encrypted');
            }
        });

        $hasPlainColumn = Schema::hasColumn('modules_registry', 'secret_key');
        $hasHashColumn = Schema::hasColumn('modules_registry', 'secret_key_hash');

        $modules = DB::table('modules_registry')->get();
        foreach ($modules as $module) {
            $rawSecret = null;

            if ($hasPlainColumn && !empty($module->secret_key)) {
                $rawSecret = (string) $module->secret_key;
            } elseif ($hasHashColumn && !empty($module->secret_key_hash) && !str_starts_with((string) $module->secret_key_hash, '$2y$')) {
                $rawSecret = (string) $module->secret_key_hash;
            }

            if ($rawSecret !== null && empty($module->secret_key_encrypted)) {
                $preview = strlen($rawSecret) > 10
                    ? substr($rawSecret, 0, 6) . '...' . substr($rawSecret, -4)
                    : str_repeat('*', strlen($rawSecret));

                $updates = [
                    'secret_key_encrypted' => Crypt::encryptString($rawSecret),
                    'secret_key_preview' => $preview,
                ];

                if ($hasPlainColumn) {
                    $updates['secret_key'] = null;
                }

                DB::table('modules_registry')
                    ->where('id', $module->id)
                    ->update($updates);
            }
        }
    }

    public function down(): void
    {
        if (!Schema::hasTable('modules_registry')) {
            return;
        }

        Schema::table('modules_registry', function (Blueprint $table) {
            if (Schema::hasColumn('modules_registry', 'secret_key_preview')) {
                $table->dropColumn('secret_key_preview');
            }
            if (Schema::hasColumn('modules_registry', 'secret_key_encrypted')) {
                $table->dropColumn('secret_key_encrypted');
            }
        });
    }
};
