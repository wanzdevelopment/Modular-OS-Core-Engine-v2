<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Add optional backend_url and health_url to modules_registry for dynamic BFF routing and health probing.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('modules_registry', function (Blueprint $table) {
            $table->string('backend_url', 500)->nullable()->after('remote_entry_url');
            $table->string('health_url', 500)->nullable()->after('backend_url');
        });
    }

    public function down(): void
    {
        Schema::table('modules_registry', function (Blueprint $table) {
            $table->dropColumn(['backend_url', 'health_url']);
        });
    }
};
