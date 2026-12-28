<?php

use App\Models\User;
use Illuminate\Database\Connection;
use Illuminate\Support\Facades\DB;
use Illuminate\Testing\TestResponse;

const EVENING = 'e0000000-0000-4000-8000-000000000001';

function orderId(int $number): string
{
    return "a0000000-0000-4000-8000-00000000000$number";
}

/** Three orders in one request, as from a cashier who was offline. */
function sendThree(User $cashier): TestResponse
{
    return test()->actingAs($cashier)->postJson('/api/sync', [
        'cursor' => 0,
        'role' => 'cashier',
        'operations' => array_map(fn (int $number) => [
            'id' => orderId($number),
            'type' => 'order.create',
            'author' => 'cashier',
            'device' => 'd0000000-0000-4000-8000-000000000001',
            'at' => 1786730400000,
            'data' => [
                'evening_id' => EVENING,
                'number' => $number,
                'customer' => "Segretissimo $number",
                'lines' => [['product_id' => 1, 'name' => 'Acqua', 'price_cents' => 100, 'quantity' => 1]],
            ],
        ], [1, 2, 3]),
    ]);
}

/** Another connection to the same database. */
function secondConnection(): Connection
{
    config(['database.connections.second' => config('database.connections.mysql')]);

    return DB::connection('second');
}

/** Runs the task once, right after the first query of this kind about the order. */
function justAfter(string $sql, int $number, Closure $task): void
{
    $done = false;
    DB::listen(function ($query) use ($sql, $number, $task, &$done) {
        if (! $done && str_starts_with($query->sql, $sql) && in_array(orderId($number), $query->bindings, true)) {
            $done = true;
            $task();
        }
    });
}

function expectNothingStored(): void
{
    foreach (['sync_log', 'evenings', 'orders', 'order_lines', 'anomalies'] as $table) {
        expect(secondConnection()->table($table)->count())->toBe(0);
    }
}

function expectEachStoredOnce(TestResponse $response): void
{
    $ids = array_map(orderId(...), [1, 2, 3]);
    $response->assertOk()->assertJson(['accepted' => $ids, 'refused' => []]);
    expect(DB::table('sync_log')->orderBy('id')->pluck('operation_id')->all())->toBe($ids);
    expect(DB::table('orders')->orderBy('id')->pluck('id')->all())->toBe($ids);
    expect(DB::table('order_lines')->orderBy('order_id')->pluck('order_id')->all())->toBe($ids);
}

test('when the connection drops nothing is saved nor confirmed, and sending again saves each order once', function (string $sql, int $number) {
    $cashier = User::factory()->create();
    justAfter($sql, $number, function () {
        $id = DB::selectOne('select connection_id() as id')->id;
        secondConnection()->statement("kill $id");
        while (secondConnection()->selectOne('select count(*) as open from information_schema.processlist where id = ?', [$id])->open) {
            usleep(5000);
        }
    });

    $log = logFileOf(fn () => sendThree($cashier)->assertServerError()->assertDontSee('Segretissimo')->assertJsonMissing(['accepted' => []]));

    expect($log)->toContain('not saved')->not->toContain('Segretissimo');
    expectNothingStored();
    expectEachStoredOnce(sendThree($cashier));
})->with([
    'before writing an order' => ['select `data` from `sync_log`', 2],
    'while writing an order' => ['insert into `sync_log`', 2],
    'between two orders' => ['insert into `order_lines`', 2],
    'before the commit' => ['insert into `order_lines`', 3],
]);

test('when MySQL undoes the whole transaction because of a deadlock, nothing is saved nor confirmed', function () {
    $cashier = User::factory()->create();
    [$test, $other] = stream_socket_pair(STREAM_PF_UNIX, STREAM_SOCK_STREAM, 0);
    stream_set_timeout($test, 10);
    stream_set_timeout($other, 10);
    // It holds the second order and wants the evening, which the request holds while it wants the second order.
    $rival = inAnotherProcess(function () use ($other) {
        DB::beginTransaction();
        // MySQL sacrifices the transaction that has written less.
        DB::table('evenings')->insert(array_map(fn (int $n) => ['id' => sprintf('f0000000-0000-4000-8000-%012d', $n)], range(1, 500)));
        DB::table('orders')->insert(['id' => orderId(2)]);
        fwrite($other, "ready\n");
        fgets($other);
        DB::table('evenings')->insert(['id' => EVENING]);
        DB::rollBack();
    });
    expect(fgets($test))->toBe("ready\n");
    justAfter('select `data` from `sync_log`', 2, function () use ($test) {
        fwrite($test, "go\n");
        usleep(300_000);
    });

    $log = logFileOf(fn () => sendThree($cashier)->assertServerError()->assertDontSee('Segretissimo'));
    pcntl_waitpid($rival, $status);

    expect($log)->toContain('not saved')->not->toContain('Segretissimo');
    expectNothingStored();
    expectEachStoredOnce(sendThree($cashier));
});

test('when only one order cannot be saved because its place is locked, the others are', function () {
    $cashier = User::factory()->create();
    DB::statement('set session innodb_lock_wait_timeout = 1');
    $rival = secondConnection();
    $rival->beginTransaction();
    $rival->table('orders')->insert(['id' => orderId(2)]);

    try {
        $log = logFileOf(function () use ($cashier) {
            expect(sendThree($cashier)->assertOk()->json('accepted'))->toBe([orderId(1), orderId(3)]);
        });
    } finally {
        // Otherwise a failure would leave the tables locked for the next tests.
        $rival->rollBack();
    }

    expect($log)->toContain(orderId(2))->not->toContain('Segretissimo');
    expect(DB::table('orders')->orderBy('id')->pluck('id')->all())->toBe([orderId(1), orderId(3)]);
    sendThree($cashier)->assertOk();
    expect(DB::table('sync_log')->orderBy('id')->pluck('operation_id')->all())->toBe([orderId(1), orderId(3), orderId(2)]);
    expect(DB::table('orders')->count())->toBe(3);
});

test('when MySQL undoes the whole transaction for any other reason, nothing is saved nor confirmed', function () {
    // As when its lock table is full, or at a lock timeout with innodb_rollback_on_timeout: both need another configuration.
    $cashier = User::factory()->create();
    justAfter('select `data` from `sync_log`', 2, function () {
        DB::connection()->getPdo()->exec('rollback');
        throw new RuntimeException('The total number of locks exceeds the lock table size');
    });

    sendThree($cashier)->assertServerError();
    expectNothingStored();
    expectEachStoredOnce(sendThree($cashier));
});
