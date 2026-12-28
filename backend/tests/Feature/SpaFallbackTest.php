<?php

beforeEach(function () {
    $this->publicPath = sys_get_temp_dir().'/comanda-public-'.uniqid();
    mkdir($this->publicPath);
    file_put_contents($this->publicPath.'/index.html', '<div id="app"></div>');
    $this->app->usePublicPath($this->publicPath);
});

afterEach(function () {
    unlink($this->publicPath.'/index.html');
    rmdir($this->publicPath);
});

test('client-side routes receive the static build', function (string $path) {
    $response = $this->get($path)->assertOk();

    expect($response->baseResponse->getFile()->getContent())->toBe('<div id="app"></div>');
    // A stale shell would point at assets removed by a newer build.
    expect($response->headers->get('Cache-Control'))->toContain('no-cache');
})->with(['/', '/cassa', '/operatore', '/admin', '/admin/qualcosa', '/apiario']);

test('the static build is served without opening a session', function () {
    $response = $this->get('/')->assertOk()->assertHeader('Content-Type', 'text/html; charset=UTF-8');

    expect($response->headers->getCookies())->toBeEmpty();
});

test('API, Sanctum and asset paths never fall back to the SPA', function (string $path) {
    $this->get($path)->assertNotFound();
})->with(['/api', '/api/sconosciuta', '/sanctum', '/sanctum/sconosciuta', '/assets/vecchio.js']);

test('a missing file is reported instead of returning the SPA', function (string $path) {
    $this->get($path)->assertNotFound();
})->with(['/sw.js', '/manifest.json', '/icons/icon-192.png', '/icons', '/apple-touch-icon.png']);

test('the CSRF endpoint answers from Sanctum', function () {
    $this->get('/sanctum/csrf-cookie')->assertNoContent()->assertCookie('XSRF-TOKEN');
});
