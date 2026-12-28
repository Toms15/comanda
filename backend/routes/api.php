<?php

use App\Enums\Role;
use App\Http\Controllers\SessionController;
use Illuminate\Support\Facades\Route;

Route::post('/login', [SessionController::class, 'store'])->middleware('throttle:login');

Route::middleware('auth:sanctum')->group(function () {
    Route::get('/user', [SessionController::class, 'show']);
    Route::post('/logout', [SessionController::class, 'destroy']);

    // Every route of an area belongs in its group, so the server denies it to the other roles.
    foreach (Role::cases() as $role) {
        Route::prefix($role->value)->middleware("role:{$role->value}")->group(function () {
            Route::get('/', fn () => response()->noContent());
        });
    }
});
