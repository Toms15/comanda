<?php

use App\Enums\Role;
use App\Http\Controllers\PriceListController;
use App\Http\Controllers\SessionController;
use App\Http\Controllers\SyncController;
use App\Http\Controllers\TakeoverController;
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

    Route::post('/sync', SyncController::class)->middleware('role:cashier,operator');
    Route::post('/takeover', TakeoverController::class)->middleware('role:cashier,operator');

    Route::prefix('admin')->middleware('role:admin')->controller(PriceListController::class)->group(function () {
        Route::get('/price-list', 'show');
        Route::post('/categories', 'storeCategory');
        Route::put('/categories/order', 'orderCategories');
        Route::patch('/categories/{category}', 'updateCategory');
        Route::put('/categories/{category}/products/order', 'orderProducts');
        Route::post('/products', 'storeProduct');
        Route::patch('/products/{product}', 'updateProduct');
        Route::post('/products/{product}/count', 'countProduct');
        Route::post('/awaited/{seat}/dismiss', 'stopWaiting')->whereNumber('seat');
    });
});
