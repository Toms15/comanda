<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * MySQL does not undo what an interrupted attempt has left, so every step is skipped if already done.
 * Nothing is dropped here, unlike in the previous migration: these tables hold paid orders.
 */
return new class extends Migration
{
    public function up(): void
    {
        if (! Schema::hasColumn('sync_log', 'operation_id')) {
            Schema::table('sync_log', fn (Blueprint $table) => $table->uuid('operation_id')->nullable());
        }
        if (! Schema::hasIndex('sync_log', ['operation_id'], 'unique')) {
            Schema::table('sync_log', fn (Blueprint $table) => $table->unique('operation_id'));
        }

        // The times are those of the devices, in milliseconds. No foreign keys: a valid order is stored whatever it refers to.
        // Without the opening it is a provisional evening, known only from its orders.
        $this->create('evenings', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->unsignedInteger('first_number')->nullable();
            $table->unsignedBigInteger('opened_at')->nullable();
        });

        // Without a number the order itself has not arrived yet, only something about it.
        $this->create('orders', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->uuid('evening_id')->nullable();
            $table->unsignedInteger('number')->nullable();
            $table->string('customer', 40)->nullable();
            $table->unsignedBigInteger('confirmed_at')->nullable();
            $table->unsignedBigInteger('received_at')->nullable();
        });
        if (! Schema::hasIndex('orders', ['number'])) {
            Schema::table('orders', fn (Blueprint $table) => $table->index('number'));
        }

        $this->create('order_lines', function (Blueprint $table) {
            $table->uuid('order_id');
            $table->unsignedTinyInteger('position');
            $table->unsignedBigInteger('product_id');
            $table->string('name', 40);
            $table->unsignedInteger('price_cents');
            $table->unsignedInteger('quantity');
            $table->primary(['order_id', 'position']);
        });

        // The fingerprint identifies type and data: the same anomaly is recorded once.
        $this->create('anomalies', function (Blueprint $table) {
            $table->id();
            $table->string('type', 40);
            $table->json('data');
            $table->char('fingerprint', 64);
            $table->timestamp('created_at')->useCurrent();
        });
        if (! Schema::hasIndex('anomalies', ['fingerprint'], 'unique')) {
            Schema::table('anomalies', fn (Blueprint $table) => $table->unique('fingerprint'));
        }
    }

    public function down(): void
    {
        foreach (['anomalies', 'order_lines', 'orders', 'evenings'] as $table) {
            Schema::dropIfExists($table);
        }
        // The operations stay in the log: it never loses entries.
        if (Schema::hasColumn('sync_log', 'operation_id')) {
            Schema::table('sync_log', fn (Blueprint $table) => $table->dropColumn('operation_id'));
        }
    }

    private function create(string $table, Closure $columns): void
    {
        if (! Schema::hasTable($table)) {
            Schema::create($table, $columns);
        }
    }
};
