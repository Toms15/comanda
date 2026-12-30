<?php

use App\Models\Product;
use App\Sync\Stock;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

function salesStored(): array
{
    return DB::table('stock_movements')->orderBy('id')->get(['id', 'product_id', 'type', 'quantity', 'order_id'])
        ->map(fn ($row) => (array) $row)->all();
}

test('the migration can run again after stopping at any step, and counts the orders already stored once', function () {
    $migration = require database_path('migrations/2026_12_29_100000_create_stock_movements.php');
    $schemas = fn () => array_map(fn ($table) => DB::selectOne("show create table `$table`")->{'Create Table'}, ['products', 'stock_movements']);
    $expectedSchemas = preg_replace('/ AUTO_INCREMENT=\d+/', '', $schemas());

    $product = Product::factory()->create(['name' => 'Salamella']);
    $orders = [
        'a0000000-0000-4000-8000-000000000001' => [[$product->id, 2], [999, 1], [$product->id, 3]],
        'ffffffff-ffff-ffff-ffff-ffffffffffff' => [[$product->id, 1]],
    ];
    foreach ($orders as $id => $lines) {
        foreach ($lines as $index => [$productId, $quantity]) {
            DB::table('order_lines')->insert([
                'order_id' => $id, 'position' => $index + 1, 'product_id' => $productId, 'name' => 'x', 'price_cents' => 1, 'quantity' => $quantity,
            ]);
        }
        // What an order that arrives today leaves.
        Stock::moveOrder($id, array_map(fn ($line) => ['product_id' => $line[0], 'quantity' => $line[1]], $lines));
    }
    $expected = salesStored();
    expect($expected)->toHaveCount(3);

    $left = PHP_INT_MAX;
    DB::listen(function ($query) use (&$left) {
        if (preg_match('/^(create|alter|insert)/', $query->sql) && --$left === 0) {
            throw new RuntimeException('Interrupted');
        }
    });
    $stops = 0;
    do {
        $migration->down();
        expect(Schema::hasColumn('products', 'initial_quantity'))->toBeFalse();
        $left = ++$stops;
        try {
            $migration->up();
            $interrupted = false;
        } catch (RuntimeException) {
            $interrupted = true;
        }
        $left = PHP_INT_MAX;

        $migration->up();

        expect(preg_replace('/ AUTO_INCREMENT=\d+/', '', $schemas()))->toBe($expectedSchemas);
        expect(salesStored())->toBe($expected);
        expect($product->fresh())->name->toBe('Salamella')->initial_quantity->toBeNull()->low_stock_threshold->toBe(0);
    } while ($interrupted && $stops < 20);
    expect($stops)->toBeGreaterThan(4)->toBeLessThan(20);
});

test('the table of the states is added without touching products, movements and orders, also if run again', function () {
    $migration = require database_path('migrations/2026_12_30_000000_create_product_states.php');
    $migration->down();
    $product = Product::factory()->create(['initial_quantity' => 30]);
    Stock::moveOrder('a0000000-0000-4000-8000-000000000001', [['product_id' => $product->id, 'quantity' => 2]]);
    DB::table('orders')->insert(['id' => 'a0000000-0000-4000-8000-000000000001', 'number' => 1, 'customer' => 'Mario']);
    $data = fn () => array_map(fn ($table) => DB::table($table)->get()->map(fn ($row) => (array) $row)->all(), ['products', 'stock_movements', 'orders']);
    $before = $data();

    $migration->up();
    DB::table('product_states')->insert(['product_id' => $product->id, 'status' => 'reworking', 'sequence' => 1, 'at' => 1, 'operation_id' => 'f0000000-0000-4000-8000-000000000001']);
    $migration->up();

    expect($data())->toBe($before);
    expect(DB::table('product_states')->count())->toBe(1);
});
