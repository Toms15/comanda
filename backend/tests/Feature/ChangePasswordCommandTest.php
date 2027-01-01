<?php

use App\Models\User;

test('a forgotten password is changed from the command line, and the account stays the same', function () {
    $user = User::factory()->create(['username' => 'cassa', 'password' => 'quella-di-prima']);

    $this->artisan('user:password', ['username' => 'cassa'])
        ->expectsQuestion('Nuova password', 'una-password-nuova')
        ->expectsQuestion('Ripeti la password', 'una-password-nuova')
        ->assertSuccessful();

    $this->withHeader('Origin', config('app.url'));
    $this->postJson('/api/login', ['username' => 'cassa', 'password' => 'quella-di-prima'])->assertUnprocessable();
    $this->postJson('/api/login', ['username' => 'cassa', 'password' => 'una-password-nuova'])
        ->assertOk()->assertExactJson(['username' => 'cassa', 'role' => $user->role->value]);
});

test('an invalid password changes nothing', function (string $password, string $confirmation) {
    $user = User::factory()->create(['username' => 'cassa']);

    $this->artisan('user:password', ['username' => 'cassa'])
        ->expectsQuestion('Nuova password', $password)
        ->expectsQuestion('Ripeti la password', $confirmation)
        ->assertFailed();

    expect($user->fresh()->password)->toBe($user->password);
})->with([['corta', 'corta'], ['una-password-lunga', 'altra-password']]);

test('an unknown account is said', function () {
    $this->artisan('user:password', ['username' => 'nessuno'])
        ->expectsOutput('Non esiste un account con questo nome utente.')
        ->assertFailed();
});
