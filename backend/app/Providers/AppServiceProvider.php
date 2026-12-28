<?php

namespace App\Providers;

use Illuminate\Cache\RateLimiting\Limit;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\ServiceProvider;
use Illuminate\Support\Str;
use Symfony\Component\HttpFoundation\Response;

class AppServiceProvider extends ServiceProvider
{
    public function boot(): void
    {
        // Both iPads share one hotspot IP, so the strict limit is per username.
        // Only failed attempts count.
        RateLimiter::for('login', function (Request $request) {
            // MySQL ignores case and accents when it looks up the username, so the key must too.
            $username = $request->input('username');
            $username = is_string($username) ? Str::lower(Str::transliterate($username)) : '';

            $failed = fn (Response $response) => $response->getStatusCode() === 422;

            return [
                Limit::perMinute(5)->by('user:'.$request->ip().'|'.$username)->after($failed),
                Limit::perMinute(30)->by('ip:'.$request->ip())->after($failed),
            ];
        });
    }
}
