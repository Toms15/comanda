<?php

use Illuminate\Support\Facades\Route;

// Any other path belongs to the SPA router. The API, Sanctum and missing files must 404 instead:
// an HTML page in place of the service worker or an icon would hide a broken build.
// The shell is a static file: it needs no session, so it opens even when the database is down.
Route::get('/{path?}', fn () => response()->file(public_path('index.html'), [
    'Cache-Control' => 'no-cache',
    // Without it Symfony guesses the type through fileinfo, which can exhaust PHP's default memory limit.
    'Content-Type' => 'text/html; charset=UTF-8',
]))->where('path', '(?!(?:api|sanctum|assets|icons)(?:/|$))(?!.*\.[^/]+$).*')->withoutMiddleware('web');
