<?php

use App\Enums\Role;
use App\Models\Product;
use App\Models\User;
use Illuminate\Support\Facades\DB;

/** Runs both at once: the second starts while the first has changed the stock and has not committed yet. */
function whileUncommitted(Closure $first, Closure $second): void
{
    [$test, $other] = stream_socket_pair(STREAM_PF_UNIX, STREAM_SOCK_STREAM, 0);
    stream_set_timeout($test, 10);
    stream_set_timeout($other, 10);

    $firstProcess = inAnotherProcess(function () use ($first, $other) {
        $stopped = false;
        DB::listen(function ($query) use ($other, &$stopped) {
            if (! $stopped && preg_match('/^insert (ignore )?into `stock_movements`/', $query->sql)) {
                $stopped = true;
                fwrite($other, "written\n");
                fgets($other);
            }
        });
        $first();
    });
    expect(fgets($test))->toBe("written\n");
    $secondProcess = inAnotherProcess($second);
    usleep(300_000);
    fwrite($test, "commit\n");
    pcntl_waitpid($firstProcess, $status);
    pcntl_waitpid($secondProcess, $status);
}

function limited(int $quantity): int
{
    $id = Product::factory()->create()->id;
    changeLimit($id, $quantity);

    return $id;
}

function changeLimit(int $productId, int $quantity): void
{
    $admin = User::where('role', Role::Admin)->first() ?? User::factory()->create(['role' => Role::Admin]);
    test()->actingAs($admin)->patchJson("/api/admin/products/$productId", ['initial_quantity' => $quantity])->assertOk();
}

test('two cashiers selling the last item at the same time are both accepted, and only one is below zero', function () {
    $id = limited(1);
    User::factory()->create();
    $sell = fn (string $orderId) => fn () => test()->actingAs(User::where('role', Role::Cashier)->first())->postJson('/api/sync', [
        'cursor' => 0,
        'role' => 'cashier',
        'operations' => [order('e0000000-0000-4000-8000-000000000001', [
            'lines' => [['product_id' => $id, 'name' => 'Panino', 'price_cents' => 550, 'quantity' => 1]],
        ], ['id' => $orderId])],
    ])->assertOk()->assertJson(['accepted' => [$orderId]]);

    whileUncommitted($sell('a0000000-0000-4000-8000-000000000001'), $sell('a0000000-0000-4000-8000-000000000002'));

    expect(DB::table('orders')->count())->toBe(2);
    expect((int) DB::table('stock_movements')->sum('quantity'))->toBe(-1);
    $reports = DB::table('anomalies')->where('type', 'stock-below-zero')->pluck('data')->map(fn ($data) => json_decode($data, true))->all();
    expect($reports)->toEqual([['order_id' => 'a0000000-0000-4000-8000-000000000002', 'product_ids' => [$id]]]);
});

test('two admins changing the quantity at the same time leave the last one, not the sum of the changes', function () {
    $id = limited(30);

    whileUncommitted(fn () => changeLimit($id, 40), fn () => changeLimit($id, 50));

    expect(Product::find($id)->initial_quantity)->toBe(50);
    expect((int) DB::table('stock_movements')->sum('quantity'))->toBe(50);
});

/** As a device does: with its own session, and expecting every operation to be accepted. */
function sendAs(Role $role, array $operations): Closure
{
    User::where('role', $role)->first() ?? User::factory()->create(['role' => $role]);

    return fn () => test()->actingAs(User::where('role', $role)->first())
        ->postJson('/api/sync', ['cursor' => 0, 'role' => $role->value, 'operations' => $operations])
        ->assertOk()->assertJson(['accepted' => array_column($operations, 'id')]);
}

test('a load and a sale at the same time both count', function () {
    $id = limited(30);
    $sale = order('e0000000-0000-4000-8000-000000000001', [
        'lines' => [['product_id' => $id, 'name' => 'Panino', 'price_cents' => 550, 'quantity' => 28]],
    ]);

    whileUncommitted(sendAs(Role::Operator, [load($id, 30)]), sendAs(Role::Cashier, [$sale]));

    expect((int) DB::table('stock_movements')->sum('quantity'))->toBe(32);
    expect(DB::table('orders')->count())->toBe(1);
});

test('the same load sent twice at the same time counts once', function () {
    $id = limited(30);
    $send = sendAs(Role::Operator, [load($id, 30)]);

    whileUncommitted($send, $send);

    expect((int) DB::table('stock_movements')->sum('quantity'))->toBe(60);
    expect(DB::table('sync_log')->where('type', 'operation')->count())->toBe(1);
    expect(DB::table('anomalies')->count())->toBe(0);
});

test('an old state arriving at the same time as a newer load does not hide it', function (bool $loadFirst) {
    $id = limited(30);
    $load = sendAs(Role::Operator, [load($id, 30, 2)]);
    $old = sendAs(Role::Operator, [productStatus($id, 'reworking', 1), load($id, 1, 1)]);

    $loadFirst ? whileUncommitted($load, $old) : whileUncommitted($old, $load);

    expect(DB::table('product_states')->get(['status', 'sequence'])->map(fn ($row) => (array) $row)->all())
        ->toBe([['status' => 'available', 'sequence' => 2]]);
    expect((int) DB::table('stock_movements')->sum('quantity'))->toBe(61);
})->with(['the load first' => true, 'the old state first' => false]);

/** An order of two pieces, out of ten. */
function twoOfTen(): array
{
    return order('e0000000-0000-4000-8000-000000000001', [
        'lines' => [['product_id' => limited(10), 'name' => 'Panino', 'price_cents' => 550, 'quantity' => 2]],
    ]);
}

test('an order and its cancellation arriving together give the pieces back once', function (bool $orderFirst) {
    $order = twoOfTen();
    $cancel = cancel($order['id'], ['restock' => true]);
    // The cancellation alone moves nothing, so when it comes first the order is with it, and arrives once more from the other device.
    $orderFirst
        ? whileUncommitted(sendAs(Role::Cashier, [$order]), sendAs(Role::Cashier, [$cancel]))
        : whileUncommitted(sendAs(Role::Cashier, [$cancel, $order]), sendAs(Role::Cashier, [$order]));

    expect(DB::table('stock_movements')->where('type', '!=', 'initial')->orderBy('type')->pluck('quantity', 'type')->all())->toBe(['return' => 2, 'sale' => -2]);
    expect(DB::table('orders')->whereNotNull('cancelled_at')->whereNotNull('number')->count())->toBe(1);
})->with(['the order first' => true, 'the cancellation first' => false]);

test('a cancellation and the delivery at the same time are both stored', function () {
    $order = twoOfTen();
    sendAs(Role::Cashier, [$order])();

    whileUncommitted(sendAs(Role::Cashier, [cancel($order['id'], ['restock' => true])]), sendAs(Role::Operator, [status($order['id'], 'delivered', 1)]));

    expect((array) DB::table('orders')->first(['status', 'cancel_restock', 'cancel_money', 'resolved_money']))
        ->toBe(['status' => 'delivered', 'cancel_restock' => 1, 'cancel_money' => null, 'resolved_money' => null]);
    expect((int) DB::table('stock_movements')->sum('quantity'))->toBe(10);
});

test('two cashiers cancelling the same order at the same time with different choices leave one of them, whole', function () {
    $order = twoOfTen();
    sendAs(Role::Cashier, [$order])();

    whileUncommitted(sendAs(Role::Cashier, [cancel($order['id'], ['restock' => true])]), sendAs(Role::Cashier, [cancel($order['id'], ['money' => 'kept'])]));

    expect((array) DB::table('orders')->first(['cancel_restock', 'cancel_money']))->toBe(['cancel_restock' => 1, 'cancel_money' => null]);
    expect((int) DB::table('stock_movements')->sum('quantity'))->toBe(10);
    expect(DB::table('anomalies')->where('type', 'content-mismatch')->count())->toBe(1);
});

test('the matter closed twice at the same time takes the return away once', function () {
    $order = twoOfTen();
    sendAs(Role::Cashier, [$order, cancel($order['id'], ['restock' => true])])();
    $close = sendAs(Role::Cashier, [outcome($order['id'], 'kept')]);

    whileUncommitted($close, $close);

    expect((int) DB::table('stock_movements')->sum('quantity'))->toBe(8);
    expect(DB::table('anomalies')->where('type', 'content-mismatch')->count())->toBe(0);
});

test('the admin and the operator counting at the same time take the difference once', function (bool $adminFirst) {
    $id = limited(10);
    $admin = User::where('role', Role::Admin)->first();
    $count = fn (int $status) => fn () => test()->actingAs($admin)
        ->postJson("/api/admin/products/$id/count", ['counted' => 7, 'stock' => 10, 'sequence' => 1])->assertStatus($status);
    $operator = sendAs(Role::Operator, [adjustment($id, -4)]);

    $adminFirst ? whileUncommitted($count(200), $operator) : whileUncommitted($operator, $count(409));

    expect((int) DB::table('stock_movements')->sum('quantity'))->toBe($adminFirst ? 7 : 6);
    expect(DB::table('anomalies')->where('type', 'content-mismatch')->count())->toBe($adminFirst ? 1 : 0);
})->with(['the admin first' => true, 'the operator first' => false]);
