<?php

use App\Models\Category;
use App\Models\Product;
use App\Models\User;
use Illuminate\Support\Facades\DB;

test('the price list written before the log exists reaches the devices', function () {
    $migration = require database_path('migrations/2026_12_28_100000_create_sync_log.php');
    $migration->down();
    $panini = Category::factory()->create(['name' => 'Panini', 'position' => 2]);
    $bibite = Category::factory()->create(['name' => 'Bibite', 'position' => 1, 'active' => false]);
    $salamella = Product::factory()->for($panini)->create(['name' => 'Salamella', 'price_cents' => 550]);
    $acqua = Product::factory()->for($bibite)->create(['name' => 'Acqua', 'position' => 3, 'active' => false]);

    $migration->up();

    $page = $this->actingAs(User::factory()->create())->postJson('/api/sync', ['cursor' => 0])->assertOk()->json();
    expect($page['more'])->toBeFalse();
    expect($page['entries'])->toEqual([
        ['type' => 'category', 'data' => ['id' => $panini->id, 'name' => 'Panini', 'position' => 2, 'active' => true]],
        ['type' => 'category', 'data' => ['id' => $bibite->id, 'name' => 'Bibite', 'position' => 1, 'active' => false]],
        ['type' => 'product', 'data' => [
            'id' => $salamella->id, 'category_id' => $panini->id, 'name' => 'Salamella',
            'price_cents' => 550, 'position' => 1, 'active' => true,
        ]],
        ['type' => 'product', 'data' => [
            'id' => $acqua->id, 'category_id' => $bibite->id, 'name' => 'Acqua',
            'price_cents' => 350, 'position' => 3, 'active' => false,
        ]],
    ]);
});

test('the migration can run again after stopping halfway', function (string $failing, int $time) {
    $migration = require database_path('migrations/2026_12_28_100000_create_sync_log.php');
    $migration->down();
    Product::factory()->count(3)->for(Category::factory())->create();

    // MySQL does not undo the tables already created.
    $seen = 0;
    $interrupted = true;
    DB::listen(function ($query) use ($failing, $time, &$seen, &$interrupted) {
        if ($interrupted && str_starts_with($query->sql, $failing) && ++$seen === $time) {
            throw new RuntimeException('Interrupted');
        }
    });
    expect(fn () => $migration->up())->toThrow('Interrupted');
    $interrupted = false;

    $migration->up();

    $entries = $this->actingAs(User::factory()->create())
        ->postJson('/api/sync', ['cursor' => 0])->assertOk()->json('entries');
    expect(array_column($entries, 'type'))->toBe(['category', 'product', 'product', 'product']);
    expect(DB::table('sync_state')->count())->toBe(1);
})->with([
    'after the first table' => ['create table `sync_state`', 1],
    'after both tables' => ['create table `sync_log`', 1],
    'while copying the price list' => ['insert into `sync_log`', 3],
]);
