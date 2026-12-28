<?php

use App\Enums\Role;
use App\Models\Product;
use App\Models\User;
use Illuminate\Support\Facades\DB;

/**
 * Runs the task in another process, so with its own MySQL connection. Returns its process id.
 * A connection cannot be shared across a fork: both sides open a new one.
 */
function inAnotherProcess(Closure $task): int
{
    DB::disconnect();
    $pid = pcntl_fork();
    if ($pid !== 0) {
        return $pid;
    }

    try {
        $task();
    } catch (Throwable $error) {
        fwrite(STDERR, $error);
    }
    // Leaves without running the shutdown of the test suite, which belongs to the parent.
    posix_kill(posix_getpid(), SIGKILL);
    exit;
}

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
