<?php

use App\Enums\Role;
use App\Models\Product;
use App\Models\User;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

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
    $sales = DB::table('stock_movements')->where('type', 'sale')->orderBy('id')->get(['id', 'order_id', 'product_id', 'quantity']);
    expect($sales->map(fn ($row) => (array) $row)->all())->toEqual($expected['sales']);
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

test('a new product can have a quantity from the start, counted once even if it is sent again', function () {
    $category = Product::factory()->create()->category_id;
    $product = ['category_id' => $category, 'name' => 'Salamella', 'price_cents' => 550, 'initial_quantity' => 30, 'low_stock_threshold' => 5];
    $this->actingAs(User::factory()->create(['role' => Role::Admin]));

    $this->postJson('/api/admin/products', $product)->assertOk()->assertJsonPath('categories.0.products.1', [
        'id' => Product::max('id'), 'name' => 'Salamella', 'price_cents' => 550, 'active' => true,
        'initial_quantity' => 30, 'low_stock_threshold' => 5, 'stock' => 30, 'sold' => 0, 'loaded' => 0, 'status' => 'available',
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
