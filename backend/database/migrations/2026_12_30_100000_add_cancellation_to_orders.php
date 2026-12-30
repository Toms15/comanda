<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * No order already stored is cancelled. MySQL does not undo what an interrupted attempt has left, so every step is skipped if
 * already done.
 */
return new class extends Migration
{
    public function up(): void
    {
        // By the clock of the cashier's device. The reason may hold personal data, as the name and the note.
        $this->add('cancelled_at', fn (Blueprint $table) => $table->unsignedBigInteger('cancelled_at')->nullable()->after('status_operation_id'));
        $this->add('cancel_restock', fn (Blueprint $table) => $table->boolean('cancel_restock')->nullable()->after('cancelled_at'));
        $this->add('cancel_reason', fn (Blueprint $table) => $table->string('cancel_reason', 140)->nullable()->after('cancel_restock'));
        // What became of the money: said when cancelling, if the delivery was known, or later. The later word counts.
        $this->add('cancel_money', fn (Blueprint $table) => $table->string('cancel_money', 10)->nullable()->after('cancel_reason'));
        $this->add('resolved_money', fn (Blueprint $table) => $table->string('resolved_money', 10)->nullable()->after('cancel_money'));
    }

    public function down(): void
    {
        foreach (['cancelled_at', 'cancel_restock', 'cancel_reason', 'cancel_money', 'resolved_money'] as $column) {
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
