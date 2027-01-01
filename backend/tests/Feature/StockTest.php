<?php

use App\Enums\Role;
use App\Models\Product;
use App\Models\User;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Random\Engine\Mt19937;
use Random\Randomizer;

/** Changes a product as the admin does, and returns it as the admin sees it. */
function changeStock(int $productId, array $fields): array
{
    $list = test()->actingAs(User::factory()->create(['role' => Role::Admin]))
        ->patchJson("/api/admin/products/$productId", $fields)->assertOk()->json('categories');

    return collect($list)->flatMap->products->firstWhere('id', $productId);
}

/** An order of these quantities, by product id. */
function sale(array $quantities): array
{
    return order((string) Str::uuid(), ['lines' => array_map(
        fn (int $id, int $quantity) => ['product_id' => $id, 'name' => 'Panino', 'price_cents' => 550, 'quantity' => $quantity],
        array_keys($quantities),
        $quantities,
    )]);
}

/** The stock the admin sees, null for what is unlimited. */
function shownStock(): array
{
    $list = test()->actingAs(User::factory()->create(['role' => Role::Admin]))->getJson('/api/admin/price-list')->json('categories');

    return collect($list)->flatMap->products
        ->mapWithKeys(fn ($product) => [$product['id'] => $product['initial_quantity'] === null ? null : $product['stock']])->sortKeys()->all();
}

function belowZero(): array
{
    return array_values(array_filter(anomalies(), fn (array $anomaly) => $anomaly[0] === 'stock-below-zero'));
}

/** Every way the operations can arrive among the changes of the admin, which are always in the same order. */
function arrivals(array $settings, array $operations): iterable
{
    $steps = [...array_map(fn ($setting) => ['setting', $setting], $settings), ...array_map(fn ($operation) => ['operation', $operation], $operations)];
    foreach (permutations($steps) as $arrival) {
        if (array_column(array_filter($arrival, fn ($step) => $step[0] === 'setting'), 1) === $settings) {
            yield $arrival;
        }
    }
}

test('the stock is the same in every order of arrival', function (array $arrival, array $expected) {
    Product::factory()->create(['id' => 1]);
    Product::factory()->create(['id' => 2]);

    foreach ($arrival as [$kind, $step]) {
        $kind === 'operation' ? sendEach([$step]) : changeStock($step['product_id'], ['initial_quantity' => $step['initial_quantity']]);
    }

    expect(shownStock())->toBe($expected['stock']);
    $movements = DB::table('stock_movements')->whereNotNull('order_id')->orderBy('id')->get(['id', 'order_id', 'product_id', 'quantity']);
    expect($movements->map(fn ($row) => (array) $row)->all())->toEqual($expected['movements']);
    $states = DB::table('product_states')->get()->mapWithKeys(fn ($row) => [$row->product_id => ['status' => $row->status, 'expected' => $row->expected]]);
    expect($states->all())->toEqual($expected['states'] ?? []);
})->with(function () {
    foreach (shared('stock-cases') as $case) {
        foreach (arrivals($case['settings'], $case['operations']) as $index => $arrival) {
            yield "{$case['name']} #$index" => [$arrival, $case['expected']];
        }
    }
});

test('a product is unlimited until the admin gives it a quantity', function () {
    $product = Product::factory()->create();
    send([sale([$product->id => 500])])->assertOk();

    expect(shownStock())->toBe([$product->id => null]);
    expect(belowZero())->toBe([]);
});

test('the initial quantity is a movement, and each change adds the difference', function () {
    $id = Product::factory()->create()->id;
    foreach ([30, 50, 50, null, 20] as $quantity) {
        changeStock($id, ['initial_quantity' => $quantity]);
    }

    $movements = DB::table('stock_movements')->orderBy('created_at')->get();
    expect($movements->pluck('type')->unique()->all())->toBe(['initial']);
    expect($movements->pluck('quantity')->sort()->values()->all())->toBe([-50, 20, 20, 30]);
    expect(shownStock())->toBe([$id => 20]);
});

test('what has been sold comes from the sales alone, whatever else moves the stock', function () {
    $id = Product::factory()->create()->id;
    send([sale([$id => 10])])->assertOk();
    changeStock($id, ['initial_quantity' => 30]);
    $load = load($id, 20);
    send([$load, correction($load, -5)], Role::Operator)->assertOk();

    expect(changeStock($id, ['low_stock_threshold' => 5]))->toMatchArray(['stock' => 35, 'sold' => 10, 'loaded' => 15]);
});

test('pieces that go back have not been sold, so what the admin reads still adds up', function () {
    $id = Product::factory()->create()->id;
    changeStock($id, ['initial_quantity' => 30]);
    [$kept, $back, $closed] = [sale([$id => 4]), sale([$id => 3]), sale([$id => 2])];
    sendEach([$kept, $back, $closed, load($id, 10), cancel($back['id'], ['restock' => true]), cancel($closed['id'], ['restock' => true])]);
    expect(changeStock($id, ['low_stock_threshold' => 5]))->toMatchArray(['stock' => 36, 'sold' => 4, 'loaded' => 10]);

    sendEach([status($closed['id'], 'delivered', 1), outcome($closed['id'], 'kept')]);
    expect(changeStock($id, ['low_stock_threshold' => 5]))->toMatchArray(['stock' => 34, 'sold' => 6, 'loaded' => 10]);
});

test('pieces sold again before the return is taken away leave the stock below zero, and it is reported', function () {
    $id = Product::factory()->create()->id;
    changeStock($id, ['initial_quantity' => 2]);
    [$cancelled, $next] = [sale([$id => 2]), sale([$id => 2])];
    sendEach([$cancelled, cancel($cancelled['id'], ['restock' => true]), $next, status($cancelled['id'], 'delivered', 1)]);
    expect(belowZero())->toBe([]);
    sendEach([outcome($cancelled['id'], 'kept')]);

    expect(shownStock())->toBe([$id => -2]);
    expect(belowZero())->toEqual([['stock-below-zero', ['order_id' => $cancelled['id'], 'product_ids' => [$id]]]]);
});

test('an order that arrives already cancelled does not take the stock below zero', function () {
    $id = Product::factory()->create()->id;
    changeStock($id, ['initial_quantity' => 1]);
    $order = sale([$id => 2]);
    sendEach([cancel($order['id'], ['restock' => true]), $order]);

    expect(shownStock())->toBe([$id => 1]);
    expect(belowZero())->toBe([]);
});

test('whatever is done, in whatever order and however many times, the stock is that of what counts', function (int $seed) {
    $random = new Randomizer(new Mt19937($seed));
    $id = Product::factory()->create()->id;
    changeStock($id, ['initial_quantity' => 100]);
    $operations = [];
    $expected = 100;
    for ($i = 0; $i < 6; $i++) {
        $quantity = $random->getInt(1, 5);
        $order = sale([$id => $quantity]);
        [$cancelled, $restock, $resolved] = [$random->getInt(0, 3) > 0, $random->getInt(0, 3) > 0, $random->getInt(0, 1) > 0];
        array_push($operations, $order, status($order['id'], $random->getInt(0, 1) ? 'delivered' : 'ready', $random->getInt(1, 3)));
        $cancelled && $operations[] = cancel($order['id'], ['restock' => $restock]);
        $resolved && $operations[] = outcome($order['id'], 'kept');
        $expected -= $cancelled && $restock && ! $resolved ? 0 : $quantity;
    }
    sendEach($random->shuffleArray([...$operations, ...$operations]));

    expect(shownStock())->toBe([$id => $expected]);
    expect(array_intersect(array_column(anomalies(), 0), ['content-mismatch']))->toBe([]);
})->with(range(1, 10));

test('a new product can have a quantity from the start, counted once even if it is sent again', function () {
    $category = Product::factory()->create()->category_id;
    $product = ['category_id' => $category, 'name' => 'Salamella', 'price_cents' => 550, 'initial_quantity' => 30, 'low_stock_threshold' => 5];
    $this->actingAs(User::factory()->create(['role' => Role::Admin]));

    $this->postJson('/api/admin/products', $product)->assertOk()->assertJsonPath('categories.0.products.1', [
        'id' => Product::max('id'), 'name' => 'Salamella', 'price_cents' => 550, 'active' => true,
        'initial_quantity' => 30, 'low_stock_threshold' => 5, 'stock' => 30, 'sold' => 0, 'loaded' => 0,
        'adjusted' => 0, 'last_adjustment' => 0, 'undelivered' => 0, 'status' => 'available',
    ]);
    $this->postJson('/api/admin/products', $product)->assertUnprocessable();

    expect(DB::table('stock_movements')->pluck('quantity')->all())->toBe([30]);
});

test('two admins changing different fields keep both changes', function () {
    $id = Product::factory()->create(['price_cents' => 100])->id;
    changeStock($id, ['initial_quantity' => 30]);
    changeStock($id, ['low_stock_threshold' => 5]);

    expect(changeStock($id, ['price_cents' => 150]))
        ->toMatchArray(['price_cents' => 150, 'initial_quantity' => 30, 'low_stock_threshold' => 5, 'stock' => 30]);
});

test('invalid quantities are explained in Italian and nothing is saved', function (string $field, mixed $value, string $message) {
    $product = Product::factory()->create();

    $this->actingAs(User::factory()->create(['role' => Role::Admin]))
        ->patchJson("/api/admin/products/{$product->id}", ['name' => 'Altro', $field => $value])
        ->assertUnprocessable()->assertJsonPath("errors.$field.0", $message);

    expect($product->fresh()->name)->toBe($product->name);
    expect(DB::table('stock_movements')->count())->toBe(0);
})->with([
    ['initial_quantity', -1, 'La quantità non può essere negativa.'],
    ['initial_quantity', 1.5, 'La quantità non è valida.'],
    ['initial_quantity', '30', 'La quantità non è valida.'],
    ['initial_quantity', 100_000, 'La quantità massima è 99999.'],
    ['low_stock_threshold', null, 'Scrivi la soglia, oppure 0 per non avere avvisi.'],
    ['low_stock_threshold', -1, 'La soglia non può essere negativa.'],
    ['low_stock_threshold', 'poche', 'La soglia non è valida.'],
    ['low_stock_threshold', 100_000, 'La soglia massima è 99999.'],
]);

test('an order that arrives already cancelled, with its pieces back, is not blamed for what another one has sold', function () {
    $id = Product::factory()->create()->id;
    changeStock($id, ['initial_quantity' => 2]);
    [$forced, $cancelled] = [sale([$id => 3]), sale([$id => 1])];
    sendEach([$forced, cancel($cancelled['id'], ['restock' => true]), $cancelled]);

    expect(shownStock())->toBe([$id => -1]);
    expect(belowZero())->toEqual([['stock-below-zero', ['order_id' => $forced['id'], 'product_ids' => [$id]]]]);
});

test('a sale that takes the stock below zero is accepted and reported once', function () {
    [$limited, $plenty, $unlimited] = Product::factory()->count(3)->create()->pluck('id')->all();
    changeStock($limited, ['initial_quantity' => 2]);
    changeStock($plenty, ['initial_quantity' => 10]);
    $last = sale([$limited => 2]);
    $forced = sale([$limited => 1, $plenty => 1, $unlimited => 5]);

    foreach ([$last, $forced, $forced] as $order) {
        send([$order])->assertOk()->assertJson(['accepted' => [$order['id']], 'refused' => []]);
    }

    expect(belowZero())->toEqual([['stock-below-zero', ['order_id' => $forced['id'], 'product_ids' => [$limited]]]]);
    expect(shownStock())->toBe([$limited => -1, $plenty => 9, $unlimited => null]);
});

test('an order of a product the server does not know still leaves its movement', function () {
    send([sale([999_999 => 3])])->assertOk()->assertJson(['refused' => []]);

    expect(DB::table('stock_movements')->get(['product_id', 'quantity'])->map(fn ($row) => (array) $row)->all())
        ->toBe([['product_id' => 999_999, 'quantity' => -3]]);
});

test('the quantity reaches the devices inside the product, with no new type of entry', function () {
    $product = Product::factory()->create();
    changeStock($product->id, ['initial_quantity' => 30, 'low_stock_threshold' => 5]);
    send([sale([$product->id => 1])])->assertOk();

    $entries = send([])->json('entries');
    expect(array_column($entries, 'type'))->toBe(['product', 'operation']);
    expect($entries[0]['data'])->toMatchArray(['initial_quantity' => 30, 'low_stock_threshold' => 5]);
});

test('loads and states of a product the server does not know, or no longer sold, still count', function () {
    $id = Product::factory()->create(['active' => false])->id;
    changeStock($id, ['initial_quantity' => 1]);
    $operations = [load($id, 10), productStatus($id, 'reworking', 2, ['expected' => 20]), load(999_999, 5)];

    send($operations, Role::Operator)->assertOk()->assertJson(['accepted' => array_column($operations, 'id'), 'refused' => []]);

    expect(changeStock($id, ['low_stock_threshold' => 5]))->toMatchArray(['stock' => 11, 'loaded' => 10, 'status' => 'reworking']);
    expect((int) DB::table('stock_movements')->where('product_id', 999_999)->sum('quantity'))->toBe(5);
});

test('the changes of the admin leave the state of the product as the operator said', function () {
    $id = Product::factory()->create()->id;
    send([productStatus($id, 'sold_out', 1)], Role::Operator)->assertOk();

    foreach ([['initial_quantity' => 50], ['active' => false], ['active' => true], ['initial_quantity' => null]] as $fields) {
        expect(changeStock($id, $fields))->toMatchArray(['status' => 'sold_out']);
    }
});

test('two devices correcting the same load take the pieces away once', function (array $case) {
    $id = Product::factory()->create(['id' => 1])->id;
    changeStock($id, ['initial_quantity' => 5]);
    foreach ([1, 2] as $_) {
        foreach ($case['operations'] as $operation) {
            send([$operation], Role::Operator)->assertOk()->assertJson(['accepted' => [$operation['id']], 'refused' => []]);
        }
    }

    expect(shownStock())->toBe([$id => 5 + $case['expected']['left']]);
    expect(array_column(anomalies(), 0))->toBe(array_fill(0, $case['expected']['anomalies'], 'content-mismatch'));
})->with(fn () => array_map(fn (array $case) => [$case], array_column(shared('correction-cases'), null, 'name')));
