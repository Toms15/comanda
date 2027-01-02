<?php

use App\Enums\Role;
use App\Models\User;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Testing\TestResponse;

beforeEach(function () {
    // As in production.
    config(['cache.default' => 'database']);
    $this->freezeTime();
});

function syncAs(Role $role, array $body = ['cursor' => 0]): TestResponse
{
    return test()->actingAs(User::factory()->create(['role' => $role]))->postJson('/api/sync', $body);
}

/** What the cashier is told: milliseconds, or null. */
function operatorSeenAgo(): ?int
{
    return syncAs(Role::Cashier)->assertOk()->json('operator_seen_ago');
}

test('the cashier is told how long ago the operator last synced, whichever device it was', function () {
    syncAs(Role::Cashier)->assertOk()->assertJsonPath('operator_seen_ago', null);

    syncAs(Role::Operator)->assertOk()->assertJsonMissingPath('operator_seen_ago')->assertJsonPath('cashier_seen_ago', 0);
    expect(operatorSeenAgo())->toBe(0);
    $this->travel(20)->seconds();
    expect(operatorSeenAgo())->toBe(20_000);

    syncAs(Role::Operator)->assertOk();
    $this->travel(2)->seconds();
    expect(operatorSeenAgo())->toBe(2000);
});

test('who counts the stock is told how long ago each of the others last synced', function () {
    $admin = User::factory()->create(['role' => Role::Admin]);
    $seen = fn () => test()->actingAs($admin)->getJson('/api/admin/price-list')->assertOk()->json();
    syncAs(Role::Operator)->assertOk()->assertJsonPath('cashier_seen_ago', null);
    expect($seen())->toMatchArray(['cashier_seen_ago' => null, 'operator_seen_ago' => 0]);

    syncAs(Role::Cashier)->assertOk()->assertJsonMissingPath('cashier_seen_ago');
    $this->travel(30)->seconds();
    syncAs(Role::Operator)->assertOk()->assertJsonPath('cashier_seen_ago', 30_000);
    expect($seen())->toMatchArray(['cashier_seen_ago' => 30_000, 'operator_seen_ago' => 0]);
});

test('an operator who gets no answer has not been seen', function () {
    syncAs(Role::Operator, ['cursor' => 999])->assertConflict();
    syncAs(Role::Operator, ['cursor' => 0, 'role' => 'cashier', 'operations' => []])->assertForbidden();
    test()->actingAs(User::factory()->create(['role' => Role::Admin]))->postJson('/api/sync', ['cursor' => 0])->assertForbidden();

    expect(operatorSeenAgo())->toBeNull();
});

// The app tells our own 403 from that of a filter in front of the server by its empty message (`isOurRefusal` in `sync-page.ts`).
test('a 403 of ours has an empty message', function (bool $debug) {
    config(['app.debug' => $debug]);
    $answers = [
        syncAs(Role::Operator, ['cursor' => 0, 'role' => 'cashier', 'operations' => []]),
        test()->actingAs(User::factory()->create(['role' => Role::Admin]))->postJson('/api/sync', ['cursor' => 0]),
    ];

    foreach ($answers as $answer) {
        expect($answer->assertForbidden()->json('message'))->toBe('');
    }
})->with([true, false]);

test('a clock of the server set back never gives a time in the future', function () {
    syncAs(Role::Operator)->assertOk();
    $this->travel(-60)->seconds();

    expect(operatorSeenAgo())->toBe(0);
});

test('the presence adds nothing to the log and never waits for its lock', function () {
    $queries = [];
    DB::listen(function ($query) use (&$queries) {
        $queries[] = $query->sql;
    });
    syncAs(Role::Operator)->assertOk();
    operatorSeenAgo();

    expect(DB::table('sync_log')->count())->toBe(0);
    expect(array_filter($queries, fn (string $sql) => str_contains($sql, 'sync_state')))->toBe([]);
});

test('orders are saved even when the presence cannot be', function () {
    config(['cache.stores.database.table' => 'missing']);
    $evening = opening();
    $order = order($evening['id']);

    send([$evening, $order])->assertOk()->assertJson(['accepted' => [$evening['id'], $order['id']], 'operator_seen_ago' => null, 'operator_cursor' => null]);
    send([status($order['id'], 'ready', 1)], Role::Operator)->assertOk();
    cashierAsks(DB::table('sync_log')->max('id'))->assertOk();
    expect(cashierCursor())->toBeNull();
});

/** What the operator is told of the cashier: up to which entry of the log the device at work has saved everything. */
function cashierCursor(): ?int
{
    return syncAs(Role::Operator)->assertOk()->assertJsonMissingPath('operator_cursor')->json('cashier_cursor');
}

/** As the app does: without `queued` it is receiving everything again, and has not saved yet what it asks after. */
function cashierAsks(int $cursor, array $seat = ['queued' => 0], string $device = CASHIER_DEVICE): TestResponse
{
    return syncAs(Role::Cashier, ['cursor' => $cursor, 'seat' => ['role' => 'cashier', 'device' => $device, ...$seat]]);
}

test('each role is told up to where the other one has saved the log, and not what it has only been sent', function () {
    sendBy(Role::Cashier, CASHIER_DEVICE, [opening(), opening(2)]);
    $last = DB::table('sync_log')->max('id');
    expect(cashierCursor())->toBeNull();

    // All of it is in the answer, which may get lost.
    cashierAsks(0)->assertOk()->assertJsonPath('cursor', $last)->assertJsonMissingPath('cashier_cursor');
    expect(cashierCursor())->toBeNull();
    cashierAsks($last - 1)->assertOk();
    expect(cashierCursor())->toBe($last - 1);
    cashierAsks($last)->assertOk();
    expect(cashierCursor())->toBe($last);

    syncAs(Role::Operator, ['cursor' => $last, 'seat' => ['role' => 'operator', 'device' => OPERATOR_DEVICE, 'queued' => 0]])->assertOk();
    cashierAsks($last)->assertJsonPath('operator_cursor', $last);
});

test('only the device at work counts, also just after it has taken the place of another', function () {
    sendBy(Role::Cashier, CASHIER_DEVICE, [opening(), opening(2)]);
    $last = DB::table('sync_log')->max('id');
    $other = 'd0000000-0000-4000-8000-0000000000cb';
    cashierAsks($last)->assertJsonPath('seat.active', true);
    cashierAsks($last - 1, device: $other)->assertJsonPath('seat.active', false);
    expect(cashierCursor())->toBe($last);

    test()->actingAs(User::factory()->create(['role' => Role::Cashier]))
        ->postJson('/api/takeover', ['role' => 'cashier', 'device' => $other, 'generation' => 0, 'seen' => 0])->assertOk();
    expect(cashierCursor())->toBe($last - 1);
    // The one that was replaced goes on asking.
    cashierAsks($last)->assertJsonPath('seat.active', false);
    expect(cashierCursor())->toBe($last - 1);
});

test('in doubt nobody knows up to where: an unknown cursor, a log received again, an app that does not say who it is, an empty cache', function () {
    sendBy(Role::Cashier, CASHIER_DEVICE, [opening(), opening(2)]);
    $last = DB::table('sync_log')->max('id');
    // That of a new version of the local database, or of a log that is no longer this one.
    cashierAsks(9_007_199_254_740_991)->assertConflict();
    expect(cashierCursor())->toBeNull();
    cashierAsks($last, [])->assertOk();
    expect(cashierCursor())->toBeNull();

    cashierAsks($last)->assertOk();
    expect(cashierCursor())->toBe($last);
    // An app made before the seats is somebody, but nobody knows who.
    syncAs(Role::Cashier, ['cursor' => $last - 1])->assertOk();
    expect(cashierCursor())->toBe($last);
    cashierAsks($last, [])->assertOk();
    expect(cashierCursor())->toBeNull();

    cashierAsks($last)->assertOk();
    Cache::flush();
    expect(cashierCursor())->toBeNull();
});

test('a cursor of before a backup was restored means nothing, also if the cashier has not been back since', function () {
    sendBy(Role::Cashier, CASHIER_DEVICE, [opening(), opening(2)]);
    $last = DB::table('sync_log')->max('id');
    cashierAsks($last)->assertOk();
    expect(cashierCursor())->toBe($last);
    DB::table('sync_log')->where('id', $last)->delete();

    expect(cashierCursor())->toBeNull();
});
