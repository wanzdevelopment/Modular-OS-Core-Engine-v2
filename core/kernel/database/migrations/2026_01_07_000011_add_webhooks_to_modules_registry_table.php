<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('modules_registry', function (Blueprint $table) {
            $table->string('webhook_url', 500)->nullable()->after('health_url');
            $table->json('subscribed_events')->nullable()->after('allowed_scopes');
        });
    }

    public function down(): void
    {
        Schema::table('modules_registry', function (Blueprint $table) {
            $table->dropColumn(['webhook_url', 'subscribed_events']);
        });
    }
};
