<?php

use App\Enums\Role;
use App\Models\Category;
use App\Models\Product;
use App\Models\User;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

function changePriceList(string $method, string $path, array $body): void
{
    test()->actingAs(User::factory()->create(['role' => Role::Admin]))
        ->json($method, "/api/admin/$path", $body)
        ->assertOk();
}

/** What a device receives after the cursor, following every page as the app does. */
function received(int $cursor = 0, Role $role = Role::Cashier): array
{
    test()->actingAs(User::factory()->create(['role' => $role]));
    $entries = [];
    do {
        $page = test()->postJson('/api/sync', ['cursor' => $cursor])->assertOk()->json();
        expect($page['cursor'])->toBeGreaterThanOrEqual($cursor);
        $cursor = $page['cursor'];
        array_push($entries, ...$page['entries']);
    } while ($page['more']);

    return [$entries, $cursor];
}

test('cashier and operator receive the price list from the beginning', function (Role $role) {
    changePriceList('POST', 'categories', ['name' => 'Panini']);
    $category = Category::sole()->id;
    changePriceList('POST', 'products', ['category_id' => $category, 'name' => 'Salamella', 'price_cents' => 550]);

    [$entries] = received(role: $role);

    expect($entries)->toEqual([
        ['type' => 'category', 'data' => ['id' => $category, 'name' => 'Panini', 'position' => 1, 'active' => true]],
        ['type' => 'product', 'data' => [
            'id' => Product::sole()->id, 'category_id' => $category, 'name' => 'Salamella',
            'price_cents' => 550, 'position' => 1, 'active' => true, 'initial_quantity' => null, 'low_stock_threshold' => 0,
        ]],
    ]);
})->with([Role::Cashier, Role::Operator]);

test('after the cursor comes only what is new', function () {
    $product = Product::factory()->create(['price_cents' => 100]);
    changePriceList('PATCH', "products/{$product->id}", ['price_cents' => 150]);
    [, $cursor] = received();

    expect(received($cursor))->toBe([[], $cursor]);

    changePriceList('PATCH', "products/{$product->id}", ['active' => false]);
    changePriceList('PATCH', "categories/{$product->category_id}", ['name' => 'Bevande']);

    [$entries, $next] = received($cursor);
    expect($next)->toBeGreaterThan($cursor);
    expect(array_column($entries, 'type'))->toBe(['product', 'category']);
    expect($entries[0]['data'])->toMatchArray(['price_cents' => 150, 'active' => false]);
    expect($entries[1]['data'])->toMatchArray(['name' => 'Bevande']);
});

test('a new order reaches the devices, and long news come in pages', function () {
    $category = Category::factory()->create();
    $ids = Product::factory()->count(250)->for($category)->sequence(fn ($sequence) => ['position' => $sequence->index + 1])
        ->create()->pluck('id')->reverse()->values()->all();
    changePriceList('PUT', "categories/{$category->id}/products/order", ['ids' => $ids]);

    $this->actingAs(User::factory()->create());
    $first = $this->postJson('/api/sync', ['cursor' => 0])->assertOk()->json();
    expect($first['more'])->toBeTrue();
    expect(count($first['entries']))->toBeLessThan(250);

    [$entries] = received();
    $positions = array_column(array_column($entries, 'data'), 'position', 'id');
    asort($positions);
    expect(array_keys($positions))->toBe($ids);
});

test('a change that is refused or changes nothing produces no news', function () {
    $product = Product::factory()->create(['name' => 'Acqua', 'price_cents' => 100]);
    $admin = User::factory()->create(['role' => Role::Admin]);

    $this->actingAs($admin)->postJson('/api/admin/products', [
        'category_id' => $product->category_id, 'name' => 'Acqua', 'price_cents' => 1,
    ])->assertUnprocessable();
    $this->putJson('/api/admin/categories/order', ['ids' => []])->assertUnprocessable();
    changePriceList('PATCH', "products/{$product->id}", ['price_cents' => 100]);

    expect(received())->toBe([[], 0]);
});

test('a cursor the log does not know is refused, even once the log has grown past it', function () {
    $product = Product::factory()->create();
    changePriceList('PATCH', "products/{$product->id}", ['price_cents' => 111]);
    [, $cursor] = received();
    $this->postJson('/api/sync', ['cursor' => $cursor + 100])->assertConflict();

    // As after restoring a backup taken before that entry.
    DB::table('sync_log')->delete();
    $this->postJson('/api/sync', ['cursor' => $cursor])->assertConflict();

    changePriceList('PATCH', "products/{$product->id}", ['price_cents' => 222]);
    $this->actingAs(User::factory()->create())->postJson('/api/sync', ['cursor' => $cursor])->assertConflict();
    expect(received()[0])->toHaveCount(1);
});

test('an invalid cursor is refused', function (array $body) {
    $this->actingAs(User::factory()->create())->postJson('/api/sync', $body)->assertUnprocessable();
})->with([
    'missing' => [[]],
    'negative' => [['cursor' => -1]],
    'text' => [['cursor' => '1']],
    'fraction' => [['cursor' => 1.5]],
]);

test('only cashier and operator synchronise', function () {
    $this->postJson('/api/sync', ['cursor' => 0])->assertUnauthorized();
    $this->actingAs(User::factory()->create(['role' => Role::Admin]))
        ->postJson('/api/sync', ['cursor' => 0])->assertForbidden();
});

/** What a device receives in one request, saying which types of operation it understands, or nothing as the first apps. */
function pageFor(int $cursor, ?array $types = null): array
{
    return test()->actingAs(User::factory()->create(['role' => Role::Cashier]))
        ->postJson('/api/sync', ['cursor' => $cursor, ...($types ? ['types' => $types] : [])])->assertOk()->json();
}

test('an app made before loads and product states receives everything else, and is never stopped by them', function () {
    $order = order((string) Str::uuid());
    $sold = $order['data']['lines'][0]['product_id'];
    $types = ['order.create', 'stock.movement', 'product.status'];
    send([load($sold, 10), productStatus($sold, 'reworking', 2)], Role::Operator)->assertOk();
    $whole = pageFor(0, $types);
    expect($whole['entries'])->toHaveCount(2);

    // Nothing it can understand: for it, nothing has happened.
    expect(pageFor(0))->toMatchArray(['entries' => [], 'cursor' => 0, 'more' => false]);

    send([$order])->assertOk();
    $page = pageFor(0);
    expect(array_column($page['entries'], 'data'))->toEqual([$order]);
    expect($page['cursor'])->toBe(pageFor(0, $types)['cursor'])->toBeGreaterThan($whole['cursor']);
    expect(pageFor($page['cursor']))->toMatchArray(['entries' => [], 'cursor' => $page['cursor']]);
});

test('an app made before loads goes past a whole page of them', function () {
    foreach ([100, 100, 1] as $count) {
        send(array_map(fn () => load(1, 1), range(1, $count)), Role::Operator)->assertOk();
    }
    $order = order((string) Str::uuid());
    send([$order])->assertOk();

    $first = pageFor(0);
    expect($first)->toMatchArray(['entries' => [], 'more' => true]);
    expect($first['cursor'])->toBeGreaterThan(0);
    expect(array_column(pageFor($first['cursor'])['entries'], 'data'))->toEqual([$order]);
});
