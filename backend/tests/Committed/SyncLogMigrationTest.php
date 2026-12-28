<?php

use App\Models\Category;
use App\Models\Product;
use App\Models\User;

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
