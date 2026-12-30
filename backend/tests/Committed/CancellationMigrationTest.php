<?php

use App\Enums\Role;
use App\Models\Product;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

const CANCELLATION_COLUMNS = ['cancelled_at', 'cancel_restock', 'cancel_reason', 'cancel_money', 'resolved_money'];

function cancellationMigration(): object
{
    return require database_path('migrations/2026_12_30_100000_add_cancellation_to_orders.php');
}

/** Orders, movements and states already there. */
function busyStand(): array
{
    $product = Product::factory()->create(['id' => 1]);
    $order = order('e0000000-0000-4000-8000-000000000001', ['note' => 'Senza cipolla']);
    sendEach([$order, status($order['id'], 'delivered', 1), load($product->id, 30), productStatus($product->id, 'reworking', 2)]);

    return $order;
}

/** Every row but for the new columns. */
function storedRows(): array
{
    return array_map(
        fn (string $table) => DB::table($table)->get()->map(fn ($row) => array_diff_key((array) $row, array_flip(CANCELLATION_COLUMNS)))->all(),
        ['orders', 'order_lines', 'stock_movements', 'product_states', 'sync_log'],
    );
}

test('cancellations are added without touching what is stored, also after stopping at any step', function () {
    busyStand();
    $schema = fn () => DB::selectOne('show create table `orders`')->{'Create Table'};
    [$before, $expected] = [storedRows(), $schema()];
    $left = PHP_INT_MAX;
    DB::listen(function ($query) use (&$left) {
        if (str_starts_with($query->sql, 'alter') && --$left === 0) {
            throw new RuntimeException('Interrupted');
        }
    });
    foreach (range(1, count(CANCELLATION_COLUMNS)) as $stop) {
        cancellationMigration()->down();
        expect(Schema::hasColumns('orders', ['cancelled_at']))->toBeFalse();
        $left = $stop;
        expect(fn () => cancellationMigration()->up())->toThrow(RuntimeException::class);
        $left = PHP_INT_MAX;
        cancellationMigration()->up();
        cancellationMigration()->up();
        expect($schema())->toBe($expected);
        expect(storedRows())->toBe($before);
    }
    expect((array) DB::table('orders')->first(CANCELLATION_COLUMNS))->toBe(array_fill_keys(CANCELLATION_COLUMNS, null));
});

test('until the migration is run orders and states are still accepted, and cancellations wait in the queue', function () {
    $first = busyStand();
    cancellationMigration()->down();
    $second = order($first['data']['evening_id']);
    $cancel = cancel($second['id'], ['restock' => true]);

    send([$second, $cancel])->assertOk()->assertJson(['accepted' => [$second['id']], 'refused' => []]);
    sendEach([status($first['id'], 'ready', 2)]);
    expect(array_count_values(array_column(anomalies(), 0))['duplicate-number'])->toBe(1);

    cancellationMigration()->up();
    send([$cancel], Role::Cashier)->assertOk()->assertJson(['accepted' => [$cancel['id']]]);
    expect(DB::table('orders')->whereNotNull('cancelled_at')->pluck('id')->all())->toBe([$second['id']]);
    expect((int) DB::table('stock_movements')->where('order_id', $second['id'])->sum('quantity'))->toBe(0);
});
