<?php

use App\Enums\OperationType;
use App\Enums\Role;
use App\Models\Product;
use App\Sync\OperationIntake;
use Illuminate\Support\Facades\DB;

/** Everything that must not change when the same operations come again. */
function everything(): array
{
    return array_map(
        fn (string $table) => DB::table($table)->get()->map(fn (object $row) => (array) $row)->all(),
        ['sync_log' => 'sync_log', 'evenings' => 'evenings', 'orders' => 'orders', 'order_lines' => 'order_lines',
            'stock_movements' => 'stock_movements', 'product_states' => 'product_states', 'anomalies' => 'anomalies'],
    );
}

test('after a lost answer every type of operation is sent again and nothing is duplicated', function () {
    $product = Product::factory()->create(['initial_quantity' => 50])->id;
    $evening = opening();
    $order = order($evening['id']);
    $load = load($product, 20, 1);
    $ofCashier = [$evening, $order, cancel($order['id'], ['restock' => true]), outcome($order['id'], 'refunded'), closing($evening['id']), reopening($evening['id'])];
    $ofOperator = [
        operation('order.received', ['order_id' => $order['id']]), status($order['id'], 'preparing', 1),
        $load, correction($load, -5), productStatus($product, 'sold_out', 2), adjustment($product, 3),
    ];
    $types = array_values(array_unique(array_column([...$ofCashier, ...$ofOperator], 'type')));
    expect($types)->toEqualCanonicalizing(array_column(OperationType::cases(), 'value'));

    foreach ([[$ofCashier, Role::Cashier], [$ofOperator, Role::Operator]] as [$operations, $role]) {
        // The answer does not get there: the device only knows that it has to send them again.
        send($operations, $role)->assertOk();
        $before = everything();
        foreach (range(1, 2) as $_) {
            send($operations, $role)->assertOk()->assertJson(['accepted' => array_column($operations, 'id'), 'refused' => []]);
        }
        // Also when it had arrived only in part.
        send(array_slice($operations, 2), $role)->assertOk();
        expect(everything())->toBe($before);
    }
});

test('what depends on a refused operation is kept, and falls into place when that arrives', function () {
    $evening = opening();
    $order = order($evening['id']);

    // As a server that does not know those types would answer.
    send([[...$evening, 'type' => 'evening.unknown'], [...$order, 'type' => 'order.unknown'], cancel($order['id']), closing($evening['id'])])->assertOk()
        ->assertJsonCount(2, 'refused')->assertJsonCount(2, 'accepted');
    send([status($order['id'], 'preparing', 1)], Role::Operator)->assertJsonCount(1, 'accepted');

    send([$evening, $order])->assertOk()->assertJson(['accepted' => [$evening['id'], $order['id']], 'refused' => []]);
    $stored = DB::table('orders')->where('id', $order['id'])->first();
    expect($stored)->customer->toBe('Mario')->status->toBe('preparing')->cancelled_at->not->toBeNull()
        ->and(DB::table('evenings')->where('id', $evening['id'])->first())->first_number->toBe(1)->closed->toBe(1);
});

test('the server says which operations it understands, so that those refused by an older one can be sent again', function () {
    send([])->assertOk()->assertJsonPath('types', [...array_column(OperationType::cases(), 'value'), ...OperationIntake::FROM_QR]);
});
