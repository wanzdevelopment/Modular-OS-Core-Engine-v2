<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Clean v2 schema for modules_registry (MySQL & SQLite compatible).
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('modules_registry', function (Blueprint $table) {
            $table->id();
            $table->string('module_id', 100)->unique();
            $table->string('name', 150);
            $table->enum('frontend_type', ['federation', 'web-component', 'iframe'])->default('iframe');
            $table->string('remote_entry_url', 500);
            $table->text('secret_key_encrypted')->nullable();
            $table->string('secret_key_preview', 32)->nullable();
            $table->boolean('is_active')->default(true);
            $table->boolean('is_default_home')->default(false);
            $table->boolean('requires_auth')->default(false);
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('modules_registry');
    }
};
