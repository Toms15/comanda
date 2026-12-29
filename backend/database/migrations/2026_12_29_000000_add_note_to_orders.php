<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/** The orders already stored have no note, and stay as they are. */
return new class extends Migration
{
    public function up(): void
    {
        if (! Schema::hasColumn('orders', 'note')) {
            Schema::table('orders', fn (Blueprint $table) => $table->string('note', 140)->nullable()->after('customer'));
        }
    }

    public function down(): void
    {
        if (Schema::hasColumn('orders', 'note')) {
            Schema::table('orders', fn (Blueprint $table) => $table->dropColumn('note'));
        }
    }
};
