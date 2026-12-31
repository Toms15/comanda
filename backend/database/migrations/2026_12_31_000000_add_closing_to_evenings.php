<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * The evenings already stored are open. MySQL does not undo what an interrupted attempt has left, so every step is skipped if
 * already done.
 */
return new class extends Migration
{
    public function up(): void
    {
        $this->add('closed', fn (Blueprint $table) => $table->boolean('closed')->default(false)->after('opened_at'));
        // What says which closing or reopening counts: see App\Sync\OperationIntake.
        $this->add('state_sequence', fn (Blueprint $table) => $table->unsignedInteger('state_sequence')->default(0)->after('closed'));
        $this->add('state_at', fn (Blueprint $table) => $table->unsignedBigInteger('state_at')->nullable()->after('state_sequence'));
        $this->add('state_operation_id', fn (Blueprint $table) => $table->uuid('state_operation_id')->nullable()->after('state_at'));
    }

    public function down(): void
    {
        foreach (['closed', 'state_sequence', 'state_at', 'state_operation_id'] as $column) {
            if (Schema::hasColumn('evenings', $column)) {
                Schema::table('evenings', fn (Blueprint $table) => $table->dropColumn($column));
            }
        }
    }

    private function add(string $column, Closure $definition): void
    {
        if (! Schema::hasColumn('evenings', $column)) {
            Schema::table('evenings', $definition);
        }
    }
};
