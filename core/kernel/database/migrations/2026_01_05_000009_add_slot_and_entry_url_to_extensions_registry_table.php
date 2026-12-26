<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Add optional runtime slot and entry_url to extensions_registry for hot-pluggable shell extensions.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('extensions_registry', function (Blueprint $table) {
            $table->string('slot', 50)->nullable()->after('name');
            $table->string('entry_url', 500)->nullable()->after('slot');
        });
    }

    public function down(): void
    {
        Schema::table('extensions_registry', function (Blueprint $table) {
            $table->dropColumn(['slot', 'entry_url']);
        });
    }
};
