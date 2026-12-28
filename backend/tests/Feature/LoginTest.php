<?php

use App\Enums\Role;
use App\Models\User;

beforeEach(function () {
    // Sanctum treats requests coming from our own origin as the SPA.
    $this->withHeader('Origin', config('app.url'));
});

test('a user logs in and is recognised with their role', function (Role $role) {
    User::factory()->create(['username' => 'mario', 'role' => $role, 'password' => 'segreta']);

    $this->postJson('/api/login', ['username' => 'mario', 'password' => 'segreta'])
        ->assertOk()
        ->assertExactJson(['username' => 'mario', 'role' => $role->value]);

    $this->getJson('/api/user')
        ->assertOk()
        ->assertExactJson(['username' => 'mario', 'role' => $role->value]);
})->with(Role::cases());

test('wrong credentials are refused without revealing which one is wrong', function () {
    User::factory()->create(['username' => 'mario', 'password' => 'segreta']);

    $wrongPassword = $this->postJson('/api/login', ['username' => 'mario', 'password' => 'errata'])
        ->assertUnprocessable();
    $unknownUser = $this->postJson('/api/login', ['username' => 'luigi', 'password' => 'errata'])
        ->assertUnprocessable();

    expect($unknownUser->json())->toBe($wrongPassword->json());
    $this->getJson('/api/user')->assertUnauthorized();
});

test('a malformed payload is refused', function () {
    $this->postJson('/api/login', ['username' => ['mario']])
        ->assertUnprocessable()
        ->assertJsonValidationErrors(['username', 'password']);
});

test('a user logs out', function () {
    User::factory()->create(['username' => 'mario', 'password' => 'segreta']);
    $this->postJson('/api/login', ['username' => 'mario', 'password' => 'segreta'])->assertOk();

    $this->postJson('/api/logout')->assertNoContent();

    // The guard caches the user for the lifetime of the test application.
    $this->app['auth']->forgetGuards();
    $this->getJson('/api/user')->assertUnauthorized();
});

test('repeated failed logins are throttled', function () {
    foreach (range(1, 5) as $_) {
        $this->postJson('/api/login', ['username' => 'mario', 'password' => 'errata'])->assertUnprocessable();
    }

    $this->postJson('/api/login', ['username' => 'mario', 'password' => 'errata'])
        ->assertTooManyRequests()
        ->assertHeader('Retry-After');
});

test('the session survives a whole two-evening event', function () {
    User::factory()->create(['username' => 'mario', 'password' => 'segreta']);

    $cookie = $this->postJson('/api/login', ['username' => 'mario', 'password' => 'segreta'])
        ->getCookie(config('session.cookie'), decrypt: false);

    expect($cookie->getExpiresTime())->toBeGreaterThan(now()->addDays(3)->getTimestamp());
});

test('spelling variants that MySQL considers equal share the same limit', function () {
    foreach (['cassa', 'CASSA', 'càssa', 'cassà', 'Cässa'] as $username) {
        $this->postJson('/api/login', ['username' => $username, 'password' => 'errata'])->assertUnprocessable();
    }

    $this->postJson('/api/login', ['username' => 'cássa', 'password' => 'errata'])->assertTooManyRequests();
});
