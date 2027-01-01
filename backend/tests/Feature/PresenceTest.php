<?php

use App\Enums\Role;
use App\Models\User;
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

    send([$evening, $order])->assertOk()->assertJson(['accepted' => [$evening['id'], $order['id']], 'operator_seen_ago' => null]);
    send([status($order['id'], 'ready', 1)], Role::Operator)->assertOk();
});
