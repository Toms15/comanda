<?php

use App\Enums\Role;
use App\Models\Product;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

// What goes from one device to the other with a QR besides the orders: see QrOrderTest for those.

test('a cancellation read from a QR counts once, whoever brings it first, also before its order, and keeps its reason', function (array $turns) {
    $product = Product::factory()->create();
    $evening = opening();
    $order = order($evening['id'], ['lines' => [['product_id' => $product->id, 'name' => 'Acqua', 'price_cents' => 100, 'quantity' => 2]]], ['device' => CASHIER_DEVICE]);
    $cancel = cancel($order['id'], ['restock' => true, 'reason' => 'Allergia di Zoë'], ['device' => CASHIER_DEVICE, 'generation' => 3]);
    $requests = [
        'operator' => fn () => sendBy(Role::Operator, OPERATOR_DEVICE, [fromQr($cancel)])->assertJson(['accepted' => [$cancel['id']], 'refused' => []]),
        'order' => fn () => sendBy(Role::Operator, OPERATOR_DEVICE, [fromQr($order), receipt($order['id'])]),
        'cashier' => fn () => sendBy(Role::Cashier, CASHIER_DEVICE, [$evening, $order, $cancel]),
    ];
    foreach ($turns as $turn) {
        $requests[$turn]();
    }

    expect(anomalies())->toBe([])
        ->and(DB::table('orders')->count())->toBe(1)
        ->and(DB::table('orders')->first(['number', 'cancel_reason', 'cancel_restock']))->toEqual((object) ['number' => 1, 'cancel_reason' => 'Allergia di Zoë', 'cancel_restock' => 1])
        ->and(DB::table('stock_movements')->where('order_id', $order['id'])->orderBy('quantity')->pluck('quantity')->all())->toBe([-2, 2]);
    $entries = collect(sendBy(Role::Cashier, CASHIER_DEVICE, [])->json('entries'))->where('type', 'operation')->pluck('data')->where('type', 'order.cancel');
    expect($entries->count())->toBe(1)->and($entries->first())->toEqual($cancel);
})->with([
    'the operator first, twice' => [['operator', 'operator', 'cashier', 'cashier']],
    'the operator before and after' => [['operator', 'order', 'cashier', 'operator']],
    'the cashier first' => [['cashier', 'operator', 'order', 'cashier']],
]);

test('the reason of a cancellation read from a QR never ends up in an anomaly or in a log', function () {
    $order = (string) Str::uuid();
    $log = logFileOf(function () use ($order) {
        sendBy(Role::Operator, OPERATOR_DEVICE, [fromQr(cancel($order, ['restock' => false, 'reason' => 'Malore di Ada']))]);
        sendBy(Role::Cashier, CASHIER_DEVICE, [cancel($order, ['restock' => true, 'reason' => 'Malore di Ada'])]);
    });
    expect(array_column(anomalies(), 0))->toBe(['content-mismatch'])->and(json_encode(anomalies()).$log)->not->toContain('Ada');
});

/** What the operator has said of a product: 20 pieces, 5 of which by mistake, being made again, and a count. */
function stockOperations(int $product): array
{
    $load = load($product, 20, 1, ['device' => OPERATOR_DEVICE, 'generation' => 2]);

    return [
        $load,
        correction($load, -5),
        operation('product.status', ['product_id' => $product, 'status' => 'reworking', 'sequence' => 2, 'expected' => 10], ['device' => OPERATOR_DEVICE, 'generation' => 2]),
        adjustment($product, -3, 1, ['device' => OPERATOR_DEVICE]),
    ];
}

test('what the cashier has read about the stock counts once, whoever brings it first and however often', function (array $turns) {
    $product = Product::factory()->create();
    $operations = stockOperations($product->id);
    $requests = [
        'operator' => fn () => sendBy(Role::Operator, OPERATOR_DEVICE, $operations),
        'cashier' => fn () => sendBy(Role::Cashier, CASHIER_DEVICE, array_map(fromQr(...), $operations))->assertJson(['accepted' => array_column($operations, 'id'), 'refused' => []]),
        'backwards' => fn () => sendBy(Role::Cashier, CASHIER_DEVICE, array_map(fromQr(...), array_reverse($operations))),
    ];
    foreach ($turns as $turn) {
        $requests[$turn]();
    }

    expect(anomalies())->toBe([])
        ->and((int) DB::table('stock_movements')->where('product_id', $product->id)->sum('quantity'))->toBe(12)
        ->and(DB::table('product_states')->first(['status', 'expected', 'sequence']))->toEqual((object) ['status' => 'reworking', 'expected' => 10, 'sequence' => 2]);
    $entries = collect(sendBy(Role::Operator, OPERATOR_DEVICE, [])->json('entries'))->where('type', 'operation')->pluck('data')->keyBy('id');
    expect($entries->count())->toBe(4);
    foreach ($operations as $operation) {
        expect($entries[$operation['id']])->toEqual($operation);
    }
})->with([
    'the cashier first' => [['cashier', 'cashier', 'operator', 'operator']],
    'the operator first' => [['operator', 'cashier', 'operator', 'backwards']],
    'in another order' => [['backwards', 'operator', 'cashier']],
]);

test('a sale of pieces known only from a QR is no anomaly', function () {
    $product = Product::factory()->create(['initial_quantity' => 0]);
    $evening = opening();
    $sale = order($evening['id'], ['lines' => [['product_id' => $product->id, 'name' => 'Acqua', 'price_cents' => 100, 'quantity' => 4]]]);
    sendBy(Role::Cashier, CASHIER_DEVICE, [$evening, fromQr(load($product->id, 20)), $sale]);
    expect(anomalies())->toBe([]);
});

test('the cashier passes on only what the operator has said about the stock', function (array $operation) {
    sendBy(Role::Cashier, CASHIER_DEVICE, [$operation])->assertJsonPath('accepted', [])->assertJsonPath('refused.0.reason', 'role');
    expect(DB::table('sync_log')->where('type', 'operation')->count())->toBe(0);
})->with([
    'a load without the mark' => fn () => load(1, 20),
    'another mark' => fn () => [...load(1, 20), 'via' => 'copy'],
    'the receipt of an order' => fn () => fromQr(receipt((string) Str::uuid())),
    'the state of an order' => fn () => fromQr(status((string) Str::uuid(), 'ready', 1)),
    'a count of the admin' => fn () => fromQr(adjustment(1, -3, 1, ['author' => 'admin'])),
]);

test('the server says what it accepts from a QR, so that what an older one has refused is sent again', function () {
    expect(sendBy(Role::Cashier, CASHIER_DEVICE, [])->json('types'))
        ->toContain('order.create:qr', 'order.cancel:qr', 'stock.movement:qr', 'stock.adjustment:qr', 'product.status:qr')
        ->not->toContain('order.status:qr', 'evening.close:qr');
});

test('what was said by an operator who has been replaced is told apart by who made it, and not by who passes it on', function () {
    $replaced = 'd0000000-0000-4000-8000-0000000000ff';
    DB::table('seats')->insert([
        ['role' => 'operator', 'device' => $replaced, 'generation' => 0, 'since' => 1, 'replaced_at' => 2],
        ['role' => 'operator', 'device' => OPERATOR_DEVICE, 'generation' => 1, 'since' => 2, 'replaced_at' => null],
        ['role' => 'cashier', 'device' => CASHIER_DEVICE, 'generation' => 0, 'since' => 1, 'replaced_at' => null],
    ]);
    $newer = operation('product.status', ['product_id' => 1, 'status' => 'sold_out', 'sequence' => 1], ['device' => OPERATOR_DEVICE, 'generation' => 1]);
    $old = operation('product.status', ['product_id' => 1, 'status' => 'available', 'sequence' => 9], ['device' => $replaced]);
    sendBy(Role::Cashier, CASHIER_DEVICE, [fromQr($newer), fromQr($old)]);
    expect(anomalies())->toBe([['replaced-device', ['id' => $old['id'], 'type' => 'product.status', 'device' => $replaced]]])
        ->and(DB::table('product_states')->value('status'))->toBe('sold_out');
});

test('each role passes on only what it can read, as on the devices', function (Role $role) {
    $can = shared('qr-exchange')[$role->value];
    foreach (shared('malformed-operations')['bases'] as $name => $operation) {
        if ($operation['author'] === $role->value) {
            continue;
        }
        $accepted = sendBy($role, CASHIER_DEVICE, [fromQr($operation)])->json('accepted');
        expect([$name, $accepted])->toBe([$name, in_array($name, $can, true) ? [$operation['id']] : []]);
    }
})->with([Role::Operator, Role::Cashier]);
