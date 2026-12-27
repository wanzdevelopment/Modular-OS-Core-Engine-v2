<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Migration: Core users table (CAMS Authentication)
 * Contains identity fields only; no domain-specific columns (cart, loyalty points, etc.).
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('users', function (Blueprint $table) {
            $table->id();
            $table->string('email')->unique();
            $table->string('password');
            $table->string('display_name');
            $table->string('avatar')->nullable();
            
            // Core role: super_admin (kernel administration), admin, user
            $table->enum('global_role', ['super_admin', 'admin', 'user'])->default('user');
            
            // Account status: active, inactive, banned
            $table->enum('status', ['active', 'inactive', 'banned'])->default('active');
            
            $table->timestamp('last_login_at')->nullable();
            $table->rememberToken();
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('users');
    }
};

