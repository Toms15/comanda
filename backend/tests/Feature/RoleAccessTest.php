<?php

use App\Enums\Role;
use App\Models\User;

test('each role reaches only its own area', function (Role $role, string $area, int $status) {
    $this->actingAs(User::factory()->create(['role' => $role]))
        ->getJson("/api/$area")
        ->assertStatus($status);
})->with([
    [Role::Cashier, 'cashier', 204],
    [Role::Cashier, 'operator', 403],
    [Role::Cashier, 'admin', 403],
    [Role::Operator, 'cashier', 403],
    [Role::Operator, 'operator', 204],
    [Role::Operator, 'admin', 403],
    [Role::Admin, 'cashier', 403],
    [Role::Admin, 'operator', 403],
    [Role::Admin, 'admin', 204],
]);

test('a guest reaches no area', function (string $area) {
    $this->get("/api/$area")->assertUnauthorized();
})->with(['cashier', 'operator', 'admin']);
