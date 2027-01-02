<?php

use App\Enums\Role;
use App\Models\Category;
use App\Models\Product;
use App\Models\User;
use Illuminate\Support\Facades\DB;

/** The price list as [category => product names], in the order the admin sees it. */
function listedNames(): array
{
    return collect(test()->getJson('/api/admin/price-list')->assertOk()->json('categories'))
        ->mapWithKeys(fn (array $category) => [$category['name'] => array_column($category['products'], 'name')])
        ->all();
}

describe('for the admin', function () {
    beforeEach(fn () => $this->actingAs(User::factory()->create(['role' => Role::Admin])));

    test('starts empty', function () {
        $this->getJson('/api/admin/price-list')->assertOk()->assertExactJson(
            ['categories' => [], 'awaited' => [], 'evening_open' => false, 'cashier_seen_ago' => null, 'operator_seen_ago' => null],
        );
    });

    test('categories and products are added at the end, active, with the price in cents', function () {
        $this->postJson('/api/admin/categories', ['name' => ' Panini '])->assertOk();
        $this->postJson('/api/admin/categories', ['name' => 'Bibite', 'active' => false])->assertOk();
        [$panini, $bibite] = Category::orderBy('id')->pluck('id')->all();

        $this->postJson('/api/admin/products', ['category_id' => $panini, 'name' => 'Salamella', 'price_cents' => 550])->assertOk();
        $response = $this->postJson('/api/admin/products', [
            'category_id' => $panini, 'name' => 'Vegetariano', 'price_cents' => 0, 'active' => false,
        ]);

        [$salamella, $vegetariano] = Product::orderBy('id')->pluck('id')->all();
        $unlimited = ['initial_quantity' => null, 'low_stock_threshold' => 0, 'stock' => 0, 'sold' => 0, 'loaded' => 0,
            'adjusted' => 0, 'last_adjustment' => 0, 'undelivered' => 0, 'status' => 'available'];
        $response->assertOk()->assertExactJson(['evening_open' => false, 'cashier_seen_ago' => null, 'operator_seen_ago' => null, 'awaited' => [], 'categories' => [
            ['id' => $panini, 'name' => 'Panini', 'active' => true, 'products' => [
                ['id' => $salamella, 'name' => 'Salamella', 'price_cents' => 550, 'active' => true, ...$unlimited],
                ['id' => $vegetariano, 'name' => 'Vegetariano', 'price_cents' => 0, 'active' => false, ...$unlimited],
            ]],
            ['id' => $bibite, 'name' => 'Bibite', 'active' => false, 'products' => []],
        ]]);
    });

    test('two devices changing different fields keep both changes', function () {
        $product = Product::factory()->create(['name' => 'Acqua', 'price_cents' => 100]);

        $this->patchJson("/api/admin/products/{$product->id}", ['price_cents' => 150])->assertOk();
        $this->patchJson("/api/admin/products/{$product->id}", ['name' => 'Acqua naturale'])->assertOk()
            ->assertJsonPath('categories.0.products.0', [
                'id' => $product->id, 'name' => 'Acqua naturale', 'price_cents' => 150, 'active' => true,
                'initial_quantity' => null, 'low_stock_threshold' => 0, 'stock' => 0, 'sold' => 0, 'loaded' => 0,
                'adjusted' => 0, 'last_adjustment' => 0, 'undelivered' => 0, 'status' => 'available',
            ]);

        $this->patchJson("/api/admin/categories/{$product->category_id}", ['active' => false])->assertOk();
        $this->patchJson("/api/admin/categories/{$product->category_id}", ['name' => 'Bevande'])->assertOk()
            ->assertJsonPath('categories.0.name', 'Bevande')
            ->assertJsonPath('categories.0.active', false);
    });

    test('a product is deactivated and reactivated, never deleted', function () {
        $product = Product::factory()->create();

        $this->patchJson("/api/admin/products/{$product->id}", ['active' => false])->assertOk()
            ->assertJsonPath('categories.0.products.0.id', $product->id)
            ->assertJsonPath('categories.0.products.0.active', false);
        $this->patchJson("/api/admin/products/{$product->id}", ['active' => true])->assertOk()
            ->assertJsonPath('categories.0.products.0.id', $product->id)
            ->assertJsonPath('categories.0.products.0.active', true);

        $this->deleteJson("/api/admin/products/{$product->id}")->assertMethodNotAllowed();
        $this->deleteJson("/api/admin/categories/{$product->category_id}")->assertMethodNotAllowed();
    });

    test('a product moved to another category goes to its end', function () {
        $from = Category::factory()->create(['name' => 'Panini']);
        $to = Category::factory()->create(['name' => 'Bibite']);
        $moved = Product::factory()->for($from)->create(['name' => 'Acqua', 'position' => 1]);
        Product::factory()->for($to)->create(['name' => 'Birra', 'position' => 4]);

        $this->patchJson("/api/admin/products/{$moved->id}", ['category_id' => $to->id])->assertOk();

        expect(listedNames())->toBe(['Panini' => [], 'Bibite' => ['Birra', 'Acqua']]);
    });

    test('categories and products are reordered', function () {
        $panini = Category::factory()->create(['name' => 'Panini']);
        $bibite = Category::factory()->create(['name' => 'Bibite']);
        $products = collect(['Acqua', 'Birra', 'Cola'])
            ->map(fn (string $name) => Product::factory()->for($bibite)->create(['name' => $name])->id);

        $this->putJson('/api/admin/categories/order', ['ids' => [$bibite->id, $panini->id]])->assertOk();
        $this->putJson("/api/admin/categories/{$bibite->id}/products/order", [
            'ids' => [$products[2], $products[0], $products[1]],
        ])->assertOk();

        expect(listedNames())->toBe(['Bibite' => ['Cola', 'Acqua', 'Birra'], 'Panini' => []]);
    });

    test('an order based on an outdated list is refused and changes nothing', function () {
        $bibite = Category::factory()->create(['name' => 'Bibite']);
        [$acqua, $birra] = collect(['Acqua', 'Birra'])
            ->map(fn (string $name) => Product::factory()->for($bibite)->create(['name' => $name])->id)->all();
        $elsewhere = Product::factory()->create(['name' => 'Salamella'])->id;

        foreach ([[$birra], [$birra, $acqua, $elsewhere], [$birra, $elsewhere]] as $ids) {
            $this->putJson("/api/admin/categories/{$bibite->id}/products/order", ['ids' => $ids])->assertConflict();
        }
        $this->putJson('/api/admin/categories/order', ['ids' => [$bibite->id]])->assertConflict();

        expect(listedNames()['Bibite'])->toBe(['Acqua', 'Birra']);
    });

    test('invalid orders are refused', function (mixed $ids) {
        Category::factory()->create();

        $this->putJson('/api/admin/categories/order', ['ids' => $ids])->assertUnprocessable();
    })->with([[null], ['1'], [[1, 1]], [['1']], [[['id' => 1]]]]);

    test('invalid product fields are explained in Italian and nothing is saved', function (string $field, mixed $value, string $message) {
        $product = Product::factory()->create(['name' => 'Acqua', 'price_cents' => 100]);
        $before = $product->fresh()->toArray();
        $payload = ['category_id' => $product->category_id, 'name' => 'Birra', 'price_cents' => 350, 'active' => true];

        $this->postJson('/api/admin/products', [...$payload, $field => $value])
            ->assertUnprocessable()->assertJsonPath("errors.$field.0", $message);
        $this->patchJson("/api/admin/products/{$product->id}", [$field => $value])
            ->assertUnprocessable()->assertJsonPath("errors.$field.0", $message);

        expect(Product::count())->toBe(1)->and($product->fresh()->toArray())->toBe($before);
    })->with([
        'empty name' => ['name', '  ', 'Scrivi il nome.'],
        'name that is not text' => ['name', ['x'], 'Il nome non è valido.'],
        'long name' => ['name', str_repeat('a', 41), 'Il nome può avere al massimo 40 caratteri.'],
        'no price' => ['price_cents', null, 'Scrivi il prezzo.'],
        'fractional price' => ['price_cents', 3.5, 'Il prezzo non è valido.'],
        'price as text' => ['price_cents', '350', 'Il prezzo non è valido.'],
        'negative price' => ['price_cents', -1, 'Il prezzo non può essere negativo.'],
        'huge price' => ['price_cents', 100000, 'Il prezzo massimo è 999,99 €.'],
        'unknown category' => ['category_id', 999999, 'Scegli una categoria esistente.'],
        'no category' => ['category_id', null, 'Scegli una categoria.'],
        'unclear state' => ['active', 'forse', 'Lo stato non è valido.'],
    ]);

    test('a new product needs name, price and category', function () {
        $this->postJson('/api/admin/products')->assertUnprocessable()
            ->assertOnlyJsonValidationErrors(['name', 'price_cents', 'category_id']);
        $this->postJson('/api/admin/categories')->assertUnprocessable()->assertOnlyJsonValidationErrors(['name']);
    });

    test('names are unique, so a repeated save never creates a second product', function () {
        $product = Product::factory()->create(['name' => 'Acqua']);
        $category = $product->category;
        $payload = ['category_id' => $category->id, 'name' => 'acqua', 'price_cents' => 100];

        $this->postJson('/api/admin/products', $payload)->assertUnprocessable()
            ->assertJsonPath('errors.name.0', 'Esiste già un prodotto con questo nome, forse non attivo. Maiuscole, accenti ed emoji non bastano a distinguerlo: cambia nome o modifica quello.');
        $this->postJson('/api/admin/categories', ['name' => $category->name])->assertUnprocessable()
            ->assertJsonPath('errors.name.0', 'Esiste già una categoria con questo nome. Maiuscole, accenti ed emoji non bastano a distinguerla: cambia nome o modifica quella.');

        // Its own name is not a duplicate.
        $this->patchJson("/api/admin/products/{$product->id}", ['name' => 'ACQUA'])->assertOk();
        $this->patchJson("/api/admin/categories/{$category->id}", ['name' => $category->name])->assertOk();
        expect(Product::count())->toBe(1)->and(Category::count())->toBe(1);
    });

    test('a name taken by another device at the same moment is explained too', function (string $model, string $path, string $message) {
        $existing = $model::factory()->create(['name' => 'Acqua']);
        // The other device saves after the validation of this one and before its write.
        $model::saving(function () use ($model, $existing) {
            $row = (array) DB::table((new $model)->getTable())->find($existing->id);
            DB::table((new $model)->getTable())->insert([...$row, 'id' => $existing->id + 1000, 'name' => 'Birra']);
        });
        $payload = ['name' => 'Birra', 'price_cents' => 350, 'category_id' => $existing->category_id ?? null];

        $this->postJson("/api/admin/$path", $payload)->assertUnprocessable()->assertJsonPath('errors.name.0', $message);
        DB::table((new $model)->getTable())->delete($existing->id + 1000);
        $this->patchJson("/api/admin/$path/{$existing->id}", ['name' => 'Birra'])
            ->assertUnprocessable()->assertJsonPath('errors.name.0', $message);
    })->with([
        [Product::class, 'products', 'Esiste già un prodotto con questo nome, forse non attivo. Maiuscole, accenti ed emoji non bastano a distinguerlo: cambia nome o modifica quello.'],
        [Category::class, 'categories', 'Esiste già una categoria con questo nome. Maiuscole, accenti ed emoji non bastano a distinguerla: cambia nome o modifica quella.'],
    ]);

    test('ids and positions in the payload are ignored', function () {
        $product = Product::factory()->create(['position' => 1]);

        $this->patchJson("/api/admin/products/{$product->id}", ['id' => 77, 'position' => 9, 'name' => 'Birra'])->assertOk();

        expect($product->fresh())->id->toBe($product->id)->position->toBe(1)->name->toBe('Birra');
    });
});

test('nobody else can read or change the price list', function (?Role $role) {
    $product = Product::factory()->create(['name' => 'Acqua']);
    $category = $product->category_id;
    if ($role) {
        $this->actingAs(User::factory()->create(['role' => $role]));
    }

    foreach ([
        ['GET', 'price-list', []],
        ['POST', 'categories', ['name' => 'Panini']],
        ['PATCH', "categories/$category", ['name' => 'Panini']],
        ['PUT', 'categories/order', ['ids' => [$category]]],
        ['PUT', "categories/$category/products/order", ['ids' => [$product->id]]],
        ['POST', 'products', ['category_id' => $category, 'name' => 'Birra', 'price_cents' => 350]],
        ['PATCH', "products/{$product->id}", ['name' => 'Birra']],
    ] as [$method, $path, $payload]) {
        $this->json($method, "/api/admin/$path", $payload)->assertStatus($role ? 403 : 401);
    }

    expect(Product::pluck('name')->all())->toBe(['Acqua'])->and(Category::count())->toBe(1);
})->with([Role::Cashier, Role::Operator, null]);
