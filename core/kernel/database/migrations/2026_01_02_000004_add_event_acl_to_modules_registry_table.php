<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Add per-module Event Bus ACL columns to modules_registry.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('modules_registry', function (Blueprint $table) {
            $table->json('allowed_events')->nullable()->after('requires_auth');
            $table->json('allowed_scopes')->nullable()->after('allowed_events');
        });
    }

    public function down(): void
    {
        Schema::table('modules_registry', function (Blueprint $table) {
            $table->dropColumn(['allowed_events', 'allowed_scopes']);
        });
    }
};
