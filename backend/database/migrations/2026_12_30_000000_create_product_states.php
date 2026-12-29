<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/** Nothing already stored changes: a product without a row is available. */
return new class extends Migration
{
    public function up(): void
    {
        if (Schema::hasTable('product_states')) {
            return;
        }
        // No foreign key: what the operator says is stored whatever product it refers to.
        Schema::create('product_states', function (Blueprint $table) {
            $table->unsignedBigInteger('product_id')->primary();
            $table->string('status', 20);
            $table->unsignedInteger('expected')->nullable();
            // What says which state counts: see App\Sync\OperationIntake.
            $table->unsignedInteger('sequence');
            $table->unsignedBigInteger('at');
            $table->uuid('operation_id');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('product_states');
    }
};
