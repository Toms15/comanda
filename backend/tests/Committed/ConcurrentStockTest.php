<?php

use App\Enums\Role;
use App\Models\Product;
use App\Models\User;
use Illuminate\Support\Facades\DB;

/** Runs both at once: the second starts while the first has changed the stock and has not committed yet. */
function whileUncommitted(Closure $first, Closure $second): void
{
    [$test, $other] = stream_socket_pair(STREAM_PF_UNIX, STREAM_SOCK_STREAM, 0);
    stream_set_timeout($test, 10);
    stream_set_timeout($other, 10);

    $firstProcess = inAnotherProcess(function () use ($first, $other) {
        $stopped = false;
        DB::listen(function ($query) use ($other, &$stopped) {
            if (! $stopped && preg_match('/^insert (ignore )?into `stock_movements`/', $query->sql)) {
                $stopped = true;
                fwrite($other, "written\n");
                fgets($other);
            }
        });
        $first();
    });
    expect(fgets($test))->toBe("written\n");
    $secondProcess = inAnotherProcess($second);
    usleep(300_000);
    fwrite($test, "commit\n");
    pcntl_waitpid($firstProcess, $status);
    pcntl_waitpid($secondProcess, $status);
}

function limited(int $quantity): int
{
    $id = Product::factory()->create()->id;
    changeLimit($id, $quantity);

    return $id;
}

function changeLimit(int $productId, int $quantity): void
{
    $admin = User::where('role', Role::Admin)->first() ?? User::factory()->create(['role' => Role::Admin]);
    test()->actingAs($admin)->patchJson("/api/admin/products/$productId", ['initial_quantity' => $quantity])->assertOk();
}

test('two cashiers selling the last item at the same time are both accepted, and only one is below zero', function () {
    $id = limited(1);
    User::factory()->create();
    $sell = fn (string $orderId) => fn () => test()->actingAs(User::where('role', Role::Cashier)->first())->postJson('/api/sync', [
        'cursor' => 0,
        'role' => 'cashier',
        'operations' => [order('e0000000-0000-4000-8000-000000000001', [
            'lines' => [['product_id' => $id, 'name' => 'Panino', 'price_cents' => 550, 'quantity' => 1]],
        ], ['id' => $orderId])],
    ])->assertOk()->assertJson(['accepted' => [$orderId]]);

    whileUncommitted($sell('a0000000-0000-4000-8000-000000000001'), $sell('a0000000-0000-4000-8000-000000000002'));

    expect(DB::table('orders')->count())->toBe(2);
    expect((int) DB::table('stock_movements')->sum('quantity'))->toBe(-1);
    $reports = DB::table('anomalies')->where('type', 'stock-below-zero')->pluck('data')->map(fn ($data) => json_decode($data, true))->all();
    expect($reports)->toEqual([['order_id' => 'a0000000-0000-4000-8000-000000000002', 'product_ids' => [$id]]]);
});

test('two admins changing the quantity at the same time leave the last one, not the sum of the changes', function () {
    $id = limited(30);

    whileUncommitted(fn () => changeLimit($id, 40), fn () => changeLimit($id, 50));

    expect(Product::find($id)->initial_quantity)->toBe(50);
    expect((int) DB::table('stock_movements')->sum('quantity'))->toBe(50);
});
