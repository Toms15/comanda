<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * The orders already stored are new. MySQL does not undo what an interrupted attempt has left, so every step is skipped
 * if already done.
 */
return new class extends Migration
{
    public function up(): void
    {
        $this->add('status', fn (Blueprint $table) => $table->string('status', 20)->default('new')->after('received_at'));
        // What says which status counts: see App\Sync\OperationIntake.
        $this->add('status_sequence', fn (Blueprint $table) => $table->unsignedInteger('status_sequence')->default(0)->after('status'));
        $this->add('status_at', fn (Blueprint $table) => $table->unsignedBigInteger('status_at')->nullable()->after('status_sequence'));
        $this->add('status_operation_id', fn (Blueprint $table) => $table->uuid('status_operation_id')->nullable()->after('status_at'));
    }

    public function down(): void
    {
        foreach (['status', 'status_sequence', 'status_at', 'status_operation_id'] as $column) {
            if (Schema::hasColumn('orders', $column)) {
                Schema::table('orders', fn (Blueprint $table) => $table->dropColumn($column));
            }
        }
    }

    private function add(string $column, Closure $definition): void
    {
        if (! Schema::hasColumn('orders', $column)) {
            Schema::table('orders', $definition);
        }
    }
};
