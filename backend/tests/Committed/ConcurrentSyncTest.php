<?php

use App\Enums\Role;
use App\Models\Product;
use App\Models\User;
use Illuminate\Support\Facades\DB;

test('a client never skips a change that is still being saved when a later one arrives', function () {
    $slow = Product::factory()->create();
    $fast = Product::factory()->create();
    $admin = User::factory()->create(['role' => Role::Admin]);
    $cashier = User::factory()->create();
    [$test, $writer] = stream_socket_pair(STREAM_PF_UNIX, STREAM_SOCK_STREAM, 0);
    stream_set_timeout($test, 10);
    stream_set_timeout($writer, 10);

    // The first writer stops between its log entry and the commit, until the test lets it go.
    $first = inAnotherProcess(function () use ($admin, $slow, $writer) {
        DB::listen(function ($query) use ($writer) {
            if (str_starts_with($query->sql, 'insert into `sync_log`')) {
                fwrite($writer, "appended\n");
                fgets($writer);
            }
        });
        $this->actingAs($admin)->patchJson("/api/admin/products/{$slow->id}", ['price_cents' => 111])->assertOk();
    });
    expect(fgets($test))->toBe("appended\n");

    $second = inAnotherProcess(function () use ($admin, $fast) {
        $this->actingAs($admin)->patchJson("/api/admin/products/{$fast->id}", ['price_cents' => 222])->assertOk();
    });

    $cursor = 0;
    $prices = [];
    $sync = function () use ($cashier, &$cursor, &$prices) {
        $page = $this->actingAs($cashier)->postJson('/api/sync', ['cursor' => $cursor])->assertOk()->json();
        $cursor = $page['cursor'];
        array_push($prices, ...array_column(array_column($page['entries'], 'data'), 'price_cents'));
    };

    // Without the lock the second writer ends here, and the client moves past the entry not yet committed.
    $secondEnded = false;
    for ($attempt = 0; $attempt < 20 && ! $secondEnded; $attempt++) {
        usleep(50_000);
        $secondEnded = pcntl_waitpid($second, $status, WNOHANG) === $second;
        $sync();
    }

    fwrite($test, "commit\n");
    pcntl_waitpid($first, $status);
    if (! $secondEnded) {
        pcntl_waitpid($second, $status);
    }
    $sync();

    expect($prices)->toBe([111, 222]);
});

test('the same order sent at the same time by two tabs is stored once, and both are told', function () {
    $cashier = User::factory()->create();
    $order = [
        'id' => 'a0000000-0000-4000-8000-000000000001',
        'type' => 'order.create',
        'author' => 'cashier',
        'device' => 'd0000000-0000-4000-8000-000000000001',
        'at' => 1786730400000,
        'data' => [
            'evening_id' => 'e0000000-0000-4000-8000-000000000001',
            'number' => 1,
            'customer' => 'Mario',
            'lines' => [['product_id' => 1, 'name' => 'Acqua', 'price_cents' => 100, 'quantity' => 1]],
        ],
    ];
    $send = fn () => $this->actingAs($cashier)
        ->postJson('/api/sync', ['cursor' => 0, 'role' => 'cashier', 'operations' => [$order]])
        ->assertOk()->assertJson(['accepted' => [$order['id']], 'refused' => []]);
    [$test, $first] = stream_socket_pair(STREAM_PF_UNIX, STREAM_SOCK_STREAM, 0);
    stream_set_timeout($test, 10);
    stream_set_timeout($first, 10);

    // The first one stops with the order written but not committed, until the second one is on its way.
    $firstTab = inAnotherProcess(function () use ($send, $first) {
        DB::listen(function ($query) use ($first) {
            if (str_starts_with($query->sql, 'insert into `sync_log`')) {
                fwrite($first, "written\n");
                fgets($first);
            }
        });
        $send();
    });
    expect(fgets($test))->toBe("written\n");
    $secondTab = inAnotherProcess(function () use ($send, $first) {
        $send();
        fwrite($first, "told\n");
    });
    usleep(300_000);
    fwrite($test, "commit\n");

    pcntl_waitpid($firstTab, $status);
    expect(fgets($test))->toBe("told\n");
    pcntl_waitpid($secondTab, $status);

    expect(DB::table('sync_log')->count())->toBe(1);
    expect(DB::table('orders')->count())->toBe(1);
    expect(DB::table('order_lines')->count())->toBe(1);
    expect(DB::table('anomalies')->where('type', 'content-mismatch')->count())->toBe(0);
});

test('two devices of the operator changing the same order at the same time leave the highest sequence', function () {
    $operator = User::factory()->create(['role' => Role::Operator]);
    $order = order('e0000000-0000-4000-8000-000000000001');
    send([$order])->assertOk();
    $change = fn (string $status, int $sequence) => $this->actingAs($operator)
        ->postJson('/api/sync', ['cursor' => 0, 'role' => 'operator', 'operations' => [status($order['id'], $status, $sequence)]])
        ->assertOk()->assertJsonCount(1, 'accepted');
    [$test, $first] = stream_socket_pair(STREAM_PF_UNIX, STREAM_SOCK_STREAM, 0);
    stream_set_timeout($test, 10);
    stream_set_timeout($first, 10);

    // The highest one is written but not committed when the other device looks at the order.
    $highest = inAnotherProcess(function () use ($change, $first) {
        DB::listen(function ($query) use ($first) {
            if (str_starts_with($query->sql, 'update `orders`')) {
                fwrite($first, "written\n");
                fgets($first);
            }
        });
        $change('delivered', 3);
    });
    expect(fgets($test))->toBe("written\n");
    $lower = inAnotherProcess(fn () => $change('preparing', 2));
    usleep(300_000);
    fwrite($test, "commit\n");
    pcntl_waitpid($highest, $status);
    pcntl_waitpid($lower, $status);

    expect(DB::table('sync_log')->count())->toBe(3);
    expect((array) DB::table('orders')->first())->toMatchArray(['status' => 'delivered', 'status_sequence' => 3]);
});
