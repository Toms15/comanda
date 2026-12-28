<?php

use App\Models\User;

test('an account created from the command line can log in', function () {
    $this->artisan('user:create', ['username' => 'cassa', 'role' => 'cashier'])
        ->expectsQuestion('Password', 'una-password-lunga')
        ->expectsQuestion('Ripeti la password', 'una-password-lunga')
        ->assertSuccessful();

    $this->withHeader('Origin', config('app.url'))
        ->postJson('/api/login', ['username' => 'cassa', 'password' => 'una-password-lunga'])
        ->assertOk()
        ->assertExactJson(['username' => 'cassa', 'role' => 'cashier']);
});

test('an invalid account is not created', function (string $username, string $role, string $password, string $confirmation) {
    User::factory()->create(['username' => 'esistente']);

    $this->artisan('user:create', ['username' => $username, 'role' => $role])
        ->expectsQuestion('Password', $password)
        ->expectsQuestion('Ripeti la password', $confirmation)
        ->assertFailed();

    expect(User::count())->toBe(1);
})->with([
    'unknown role' => ['cassa', 'boss', 'una-password-lunga', 'una-password-lunga'],
    'short password' => ['cassa', 'cashier', 'corta', 'corta'],
    'different confirmation' => ['cassa', 'cashier', 'una-password-lunga', 'altra-password'],
    'username already taken' => ['esistente', 'cashier', 'una-password-lunga', 'una-password-lunga'],
]);

test('there is no public registration', function () {
    $this->postJson('/api/register', ['username' => 'x'])->assertNotFound();
});
