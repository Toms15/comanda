<?php

use App\Enums\Role;
use App\Models\Product;
use App\Models\User;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;

const CASHIER_DEVICE = 'd0000000-0000-4000-8000-0000000000ca';
const OPERATOR_DEVICE = 'd0000000-0000-4000-8000-0000000000fe';

/** As the operator sends what they have read from the cashier's screen. */
function fromQr(array $operation): array
{
    return [...$operation, 'via' => 'qr'];
}

function sendBy(Role $role, string $device, array $operations): TestResponse
{
    return test()->actingAs(User::factory()->create(['role' => $role]))->postJson('/api/sync', [
        'cursor' => 0, 'seat' => ['role' => $role->value, 'device' => $device], 'role' => $role->value, 'operations' => $operations,
    ])->assertOk();
}

function receipt(string $order): array
{
    return operation('order.received', ['order_id' => $order], ['device' => OPERATOR_DEVICE]);
}

test('an order read from a QR counts once, whoever brings it first and however often', function (bool $operatorFirst) {
    $product = Product::factory()->create();
    $evening = opening();
    $order = order($evening['id'], ['note' => 'Senza sale', 'lines' => [['product_id' => $product->id, 'name' => 'Acqua', 'price_cents' => 100, 'quantity' => 2]]], ['device' => CASHIER_DEVICE, 'generation' => 3]);
    $ofOperator = [fromQr($order), receipt($order['id']), status($order['id'], 'preparing', 1)];
    $requests = [
        fn () => sendBy(Role::Operator, OPERATOR_DEVICE, $ofOperator)->assertJson(['accepted' => array_column($ofOperator, 'id'), 'refused' => []]),
        fn () => sendBy(Role::Cashier, CASHIER_DEVICE, [$evening, $order, closing($evening['id'], 1, ['id' => 'ec000000-0000-4000-8000-000000000001'])]),
    ];
    // Each twice, as after a lost answer.
    foreach ($operatorFirst ? [0, 0, 1, 1, 0] : [1, 1, 0, 0, 1] as $index) {
        $requests[$index]();
    }

    expect(anomalies())->toBe([])
        ->and(DB::table('orders')->get(['id', 'number', 'status'])->map(fn ($row) => (array) $row)->all())->toBe([['id' => $order['id'], 'number' => 1, 'status' => 'preparing']])
        ->and(DB::table('order_lines')->count())->toBe(1)
        ->and(DB::table('stock_movements')->where('order_id', $order['id'])->pluck('quantity')->all())->toBe([-2])
        ->and(DB::table('evenings')->get()->map(fn ($row) => [$row->id, $row->first_number, (bool) $row->closed])->all())->toBe([[$evening['id'], 1, true]]);
    // Everybody receives it as the cashier wrote it, without the mark.
    $entries = collect(sendBy(Role::Cashier, CASHIER_DEVICE, [])->json('entries'))->where('type', 'operation')->pluck('data')->where('type', 'order.create');
    expect($entries->count())->toBe(1)->and($entries->first())->toEqual($order);
})->with(['from the operator first' => true, 'from the cashier first' => false]);

test('until the cashier sends it, the evening of an order read from a QR is provisional', function () {
    $evening = opening(5);
    $order = order($evening['id']);
    sendBy(Role::Operator, OPERATOR_DEVICE, [fromQr($order)]);
    expect(DB::table('evenings')->value('first_number'))->toBeNull()->and(DB::table('orders')->value('evening_id'))->toBe($evening['id']);

    sendBy(Role::Cashier, CASHIER_DEVICE, [$evening]);
    expect(DB::table('evenings')->pluck('first_number')->all())->toBe([5])->and(anomalies())->toBe([]);
});

test('from the operator nothing else of another role is accepted, whatever it says of itself', function (array $operation) {
    sendBy(Role::Operator, OPERATOR_DEVICE, [$operation])->assertJsonPath('accepted', [])->assertJsonPath('refused.0.reason', 'role');
    expect(DB::table('orders')->count() + DB::table('evenings')->count())->toBe(0);
})->with([
    'an order without the mark' => fn () => order((string) Str::uuid()),
    'another mark' => fn () => [...order((string) Str::uuid()), 'via' => 'copy'],
    'a mark that is not text' => fn () => [...order((string) Str::uuid()), 'via' => ['qr']],
    'a cancellation' => fn () => fromQr(cancel((string) Str::uuid())),
    'an outcome' => fn () => fromQr(outcome((string) Str::uuid(), 'kept')),
    'an evening' => fn () => fromQr(opening()),
    'a closing' => fn () => fromQr(closing((string) Str::uuid())),
]);

test('a malformed order is refused also from a QR, and the cashier gains nothing from the mark', function () {
    sendBy(Role::Operator, OPERATOR_DEVICE, [fromQr(order((string) Str::uuid(), ['customer' => ' ']))])->assertJsonPath('refused.0.reason', 'malformed');
    sendBy(Role::Cashier, CASHIER_DEVICE, [fromQr(receipt((string) Str::uuid())), fromQr(status((string) Str::uuid(), 'ready', 1))])
        ->assertJsonPath('accepted', [])->assertJsonPath('refused.*.reason', ['role', 'role']);
});

test('who passes on the order says nothing of who made it: only that one may have been replaced', function () {
    // The operator's device is replaced, and the cashier's is at work.
    $replaced = 'd0000000-0000-4000-8000-0000000000ff';
    DB::table('seats')->insert([
        ['role' => 'operator', 'device' => $replaced, 'generation' => 0, 'since' => 1, 'replaced_at' => 2],
        ['role' => 'operator', 'device' => OPERATOR_DEVICE, 'generation' => 1, 'since' => 2, 'replaced_at' => null],
        ['role' => 'cashier', 'device' => $replaced, 'generation' => 0, 'since' => 1, 'replaced_at' => 2],
        ['role' => 'cashier', 'device' => CASHIER_DEVICE, 'generation' => 1, 'since' => 2, 'replaced_at' => null],
    ]);
    sendBy(Role::Operator, $replaced, [fromQr(order((string) Str::uuid(), ['number' => 1], ['device' => CASHIER_DEVICE]))]);
    expect(anomalies())->toBe([]);

    $late = order((string) Str::uuid(), ['number' => 2], ['device' => $replaced]);
    sendBy(Role::Operator, OPERATOR_DEVICE, [fromQr($late)]);
    sendBy(Role::Cashier, $replaced, [$late]);
    expect(anomalies())->toBe([['replaced-device', ['id' => $late['id'], 'type' => 'order.create', 'device' => $replaced]]]);
});

test('the same device can be at work as the cashier and replaced as the operator', function () {
    $device = CASHIER_DEVICE;
    DB::table('seats')->insert([
        ['role' => 'cashier', 'device' => $device, 'generation' => 0, 'since' => 1, 'replaced_at' => null],
        ['role' => 'operator', 'device' => $device, 'generation' => 0, 'since' => 1, 'replaced_at' => 2],
        ['role' => 'operator', 'device' => OPERATOR_DEVICE, 'generation' => 1, 'since' => 2, 'replaced_at' => null],
    ]);
    $order = order((string) Str::uuid(), more: ['device' => $device]);
    $receipt = operation('order.received', ['order_id' => $order['id']], ['device' => $device]);
    sendBy(Role::Operator, $device, [fromQr($order), $receipt]);
    expect(anomalies())->toBe([['replaced-device', ['id' => $receipt['id'], 'type' => 'order.received', 'device' => $device]]]);
});

test('an evening whose opening never arrives can be closed by another cashier, and then the stock can be counted', function (bool $openingArrives) {
    $product = Product::factory()->create();
    $admin = User::factory()->create(['role' => Role::Admin]);
    test()->actingAs($admin)->patchJson("/api/admin/products/$product->id", ['initial_quantity' => 10])->assertOk();
    $count = fn () => test()->actingAs($admin)->postJson("/api/admin/products/$product->id/count", ['counted' => 5, 'stock' => 8, 'sequence' => 1]);
    $evening = opening();
    $order = order($evening['id']);
    sendBy(Role::Operator, OPERATOR_DEVICE, [fromQr($order)]);
    $count()->assertStatus(409);

    sendBy(Role::Cashier, CASHIER_DEVICE, [closing($evening['id'])]);
    if ($openingArrives) {
        // The broken device works again, with another order: late, but never lost.
        sendBy(Role::Cashier, CASHIER_DEVICE, [$evening, $order, $late = order($evening['id'], ['number' => 2, 'lines' => [['product_id' => Product::factory()->create()->id, 'name' => 'Tè', 'price_cents' => 100, 'quantity' => 1]]])]);
        expect(DB::table('orders')->count())->toBe(2)
            ->and(anomalies())->toEqual([['order-after-close', ['evening_id' => $evening['id'], 'order_id' => $late['id']]]]);
    }
    expect(DB::table('evenings')->pluck('closed')->map(fn ($closed) => (bool) $closed)->all())->toBe([true]);
    $count()->assertOk();
})->with(['and it never does' => false, 'and then it does' => true]);
