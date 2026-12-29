<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * MySQL does not undo what an interrupted attempt has left, so every step is skipped if already done.
 * The products already in the price list stay unlimited, and the orders already stored count as sales.
 */
return new class extends Migration
{
    public function up(): void
    {
        // Null when unlimited.
        if (! Schema::hasColumn('products', 'initial_quantity')) {
            Schema::table('products', fn (Blueprint $table) => $table->unsignedInteger('initial_quantity')->nullable()->after('active'));
        }
        if (! Schema::hasColumn('products', 'low_stock_threshold')) {
            Schema::table('products', fn (Blueprint $table) => $table->unsignedInteger('low_stock_threshold')->default(0)->after('initial_quantity'));
        }

        // Rows are only added. No foreign keys: a valid order is stored whatever it refers to.
        if (! Schema::hasTable('stock_movements')) {
            Schema::create('stock_movements', function (Blueprint $table) {
                $table->uuid('id')->primary();
                $table->unsignedBigInteger('product_id');
                $table->string('type', 20);
                $table->integer('quantity');
                $table->uuid('order_id')->nullable();
                $table->timestamp('created_at')->useCurrent();
            });
        }
        if (! Schema::hasIndex('stock_movements', ['product_id'])) {
            Schema::table('stock_movements', fn (Blueprint $table) => $table->index('product_id'));
        }

        $this->addExistingSales();
    }

    public function down(): void
    {
        Schema::dropIfExists('stock_movements');
        foreach (['initial_quantity', 'low_stock_threshold'] as $column) {
            if (Schema::hasColumn('products', $column)) {
                Schema::table('products', fn (Blueprint $table) => $table->dropColumn($column));
            }
        }
    }

    /** With the ids that App\Sync\Stock gives them. Written out here, so that later changes do not alter it. */
    private function addExistingSales(): void
    {
        DB::table('order_lines')->groupBy('order_id', 'product_id')->orderBy('order_id')->orderBy('product_id')
            ->select('order_id', 'product_id')->selectRaw('sum(quantity) as sold')->get()
            ->map(function (object $line) {
                $hash = sha1(hex2bin(str_replace('-', '', $line->order_id))."sale:{$line->product_id}");
                $variant = dechex(hexdec($hash[16]) & 0x3 | 0x8);

                return [
                    'id' => implode('-', [substr($hash, 0, 8), substr($hash, 8, 4), '5'.substr($hash, 13, 3), $variant.substr($hash, 17, 3), substr($hash, 20, 12)]),
                    'product_id' => $line->product_id,
                    'type' => 'sale',
                    'quantity' => -$line->sold,
                    'order_id' => $line->order_id,
                ];
            })
            ->chunk(500)->each(fn ($rows) => DB::table('stock_movements')->insertOrIgnore($rows->values()->all()));
    }
};
