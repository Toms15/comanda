<?php

use App\Enums\Role;
use App\Models\Product;
use App\Models\User;
use Illuminate\Support\Facades\DB;
use Illuminate\Testing\TestResponse;

/** As the admin does, with what is on the screen. */
function countAs(int $productId, int $counted, int $stock, int $sequence = 1): TestResponse
{
    return test()->actingAs(User::factory()->create(['role' => Role::Admin]))
        ->postJson("/api/admin/products/$productId/count", ['counted' => $counted, 'stock' => $stock, 'sequence' => $sequence]);
}

/** A product with this quantity, never sold. */
function counted(int $quantity): int
{
    return tap(Product::factory()->create()->id, fn (int $id) => changeStock($id, ['initial_quantity' => $quantity]));
}

function adjustments(): array
{
    return DB::table('stock_movements')->where('type', 'adjustment')->orderBy('created_at')->pluck('quantity')->all();
}

test('two devices counting the same product from the same stock take the difference once', function (array $case) {
    Product::factory()->create(['id' => 1]);
    changeStock(1, ['initial_quantity' => 10]);
    foreach ([1, 2] as $_) {
        sendEach($case['operations']);
    }

    expect(shownStock())->toBe([1 => $case['expected']['stock']]);
    expect(array_column(anomalies(), 0))->toBe(array_fill(0, $case['expected']['anomalies'], 'content-mismatch'));
})->with(fn () => array_map(fn (array $case) => [$case], array_column(shared('adjustment-cases'), null, 'name')));

test('the admin counts: the difference is a movement, and it is neither a sale nor a load', function () {
    $id = counted(30);
    $evening = opening();
    $sale = sale([$id => 5]);
    $sale['data']['evening_id'] = $evening['id'];
    sendEach([$evening, $sale, load($id, 10), productStatus($id, 'sold_out', 2), closing($evening['id'])]);

    $list = countAs($id, 32, 35)->assertOk()->assertJsonPath('evening_open', false)->json('categories');
    expect($list[0]['products'][0])->toMatchArray([
        'stock' => 32, 'sold' => 5, 'loaded' => 10, 'adjusted' => -3, 'last_adjustment' => 1, 'undelivered' => 5, 'initial_quantity' => 30, 'status' => 'sold_out',
    ]);
    expect(adjustments())->toBe([-3]);

    // What arrives later still adds up, and so does a new initial quantity.
    $late = sale([$id => 2]);
    $late['data']['evening_id'] = $evening['id'];
    sendEach([$late, load($id, 4, 3), cancel($sale['id'], ['restock' => true])]);
    expect(changeStock($id, ['initial_quantity' => 31]))->toMatchArray(['stock' => 40, 'sold' => 2, 'loaded' => 14, 'adjusted' => -3, 'undelivered' => 2]);
});

test('the same count sent again after a lost answer counts once, whatever has happened since', function () {
    $id = counted(10);
    countAs($id, 7, 10)->assertOk();
    countAs($id, 7, 10)->assertOk();
    expect(shownStock())->toBe([$id => 7]);

    send([opening(), sale([$id => 1])])->assertOk();
    countAs($id, 7, 10)->assertOk();
    expect(shownStock())->toBe([$id => 6]);
    expect(adjustments())->toBe([-3]);
    expect(anomalies())->not->toContain('content-mismatch');
});

test('a count made on a stock that is no longer that one saves nothing', function () {
    $id = counted(10);
    countAs($id, 7, 9)->assertConflict();
    countAs($id, 7, 10, 2)->assertConflict();
    countAs($id, 7, 10)->assertOk();
    // Another admin had not seen that one.
    countAs($id, 6, 10)->assertConflict();
    countAs($id, 7, 7)->assertConflict();
    expect(adjustments())->toBe([-3]);

    countAs($id, 10, 7, 2)->assertOk();
    expect(shownStock())->toBe([$id => 10]);
});

test('with as many pieces as expected nothing is registered', function () {
    $id = counted(10);
    countAs($id, 10, 10)->assertOk()->assertJsonPath('categories.0.products.0.last_adjustment', 0);

    expect(adjustments())->toBe([]);
    expect(DB::table('sync_log')->where('type', 'operation')->count())->toBe(0);
});

test('a stock below zero can be counted, with nothing left too', function () {
    $id = counted(2);
    $evening = opening();
    $sale = sale([$id => 5]);
    $sale['data']['evening_id'] = $evening['id'];
    sendEach([$evening, $sale, closing($evening['id'])]);

    countAs($id, 0, -3)->assertOk();
    expect(shownStock())->toBe([$id => 0]);
    expect(belowZero())->toHaveCount(1);
});

test('the admin counts only while every evening is closed', function () {
    $id = counted(10);
    [$first, $second] = [opening(), opening(50)];
    sendEach([$first, $second, closing($first['id'])]);
    countAs($id, 7, 10)->assertConflict();

    sendEach([closing($second['id'])]);
    countAs($id, 7, 10)->assertOk()->assertJsonPath('evening_open', false);

    // Known only from an order: its opening has still to arrive.
    sendEach([sale([$id => 1])]);
    countAs($id, 5, 6, 2)->assertConflict();
    expect(adjustments())->toBe([-3]);
});

test('a count of the operator is never refused, even with an evening open or a product unknown, unlimited or not on sale', function () {
    $unlimited = Product::factory()->create()->id;
    $inactive = Product::factory()->create(['active' => false])->id;
    sendEach([opening(), adjustment($unlimited, 4), adjustment($inactive, 5), adjustment(999_999, -2)]);

    expect(changeStock($unlimited, ['initial_quantity' => 10]))->toMatchArray(['stock' => 14, 'adjusted' => 4]);
    expect(changeStock($inactive, ['initial_quantity' => 1]))->toMatchArray(['stock' => 6]);
    expect(anomalies())->toBe([]);
});

test('what has no quantity cannot be counted by the admin', function () {
    countAs(Product::factory()->create()->id, 5, 0)->assertConflict();
    expect(adjustments())->toBe([]);
});

test('a count that is not a number of pieces is not accepted', function (mixed $counted) {
    $this->actingAs(User::factory()->create(['role' => Role::Admin]))
        ->postJson('/api/admin/products/'.counted(10).'/count', ['counted' => $counted, 'stock' => 10, 'sequence' => 1])->assertUnprocessable();
    expect(adjustments())->toBe([]);
})->with([null, -1, 1.5, '7', 100_000]);

test('only the admin counts from here, and nobody else can say to be the admin', function (Role $role) {
    $id = counted(10);
    $this->actingAs(User::factory()->create(['role' => $role]))
        ->postJson("/api/admin/products/$id/count", ['counted' => 7, 'stock' => 10, 'sequence' => 1])->assertForbidden();
    $forged = adjustment($id, -3, 1, ['author' => 'admin']);
    send([$forged], $role)->assertOk()->assertJson(['accepted' => [], 'refused' => [['id' => $forged['id'], 'reason' => 'role']]]);

    expect(adjustments())->toBe([]);
})->with([Role::Cashier, Role::Operator]);

test('the count of the admin reaches the devices that know it, and the older ones go on without it', function () {
    $id = counted(10);
    countAs($id, 7, 10)->assertOk();
    $order = sale([$id => 1]);
    send([$order])->assertOk();

    $entries = fn (array $types) => collect($this->actingAs(User::factory()->create())
        ->postJson('/api/sync', ['cursor' => 0, 'types' => $types])->assertOk()->json('entries'))->where('type', 'operation')->pluck('data')->all();
    $known = ['order.create', 'stock.movement', 'product.status'];
    expect(array_column($entries($known), 'type'))->toBe(['order.create']);
    [$count] = $entries([...$known, 'stock.adjustment']);
    expect($count)->toMatchArray(['type' => 'stock.adjustment', 'author' => 'admin', 'data' => ['product_id' => $id, 'quantity' => -3, 'sequence' => 1]]);
    expect($count['id'])->toBe(adjustment($id, -3)['id']);
});

test('the admin and the operator counting from the same stock: the first to arrive counts', function (bool $adminFirst) {
    $id = counted(10);
    $operator = adjustment($id, -4);
    if ($adminFirst) {
        countAs($id, 7, 10)->assertOk();
        sendEach([$operator]);
        expect(shownStock())->toBe([$id => 7]);
        expect(array_column(anomalies(), 0))->toBe(['content-mismatch']);
    } else {
        sendEach([$operator]);
        countAs($id, 7, 10)->assertConflict();
        expect(shownStock())->toBe([$id => 6]);
    }
})->with([true, false]);
