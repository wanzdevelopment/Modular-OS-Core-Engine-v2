<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Migration: extensions_registry table (Core Tools directory)
 * Tracks enabled/disabled state for system extensions such as CAMS and Notification Center.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('extensions_registry', function (Blueprint $table) {
            $table->id();
            $table->string('identifier')->unique()->comment('Unique extension identifier (e.g., cams, notification-center)');
            $table->string('name')->comment('Display name');
            $table->boolean('is_active')->default(true)->comment('Extension active state');
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('extensions_registry');
    }
};

