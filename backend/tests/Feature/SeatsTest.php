<?php

use App\Enums\Role;
use App\Models\Product;
use App\Models\User;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Testing\TestResponse;

const TABLET_A = 'd0000000-0000-4000-8000-00000000000a';
const TABLET_B = 'd0000000-0000-4000-8000-00000000000b';
const TABLET_C = 'd0000000-0000-4000-8000-00000000000c';

beforeEach(function () {
    config(['cache.default' => 'database']);
    $this->freezeTime();
});

/** As the app does: `known` is the highest generation it has heard of, `holding` whether it believes the seat is its own. */
function syncFrom(string $device, array $seat = [], array $operations = [], Role $role = Role::Cashier): TestResponse
{
    return test()->actingAs(User::factory()->create(['role' => $role]))->postJson('/api/sync', [
        'cursor' => 0,
        'seat' => ['role' => $role->value, 'device' => $device, ...$seat],
        ...($operations ? ['role' => $role->value, 'operations' => $operations] : []),
    ]);
}

function takeOver(string $device, ?int $known, ?int $seen, Role $role = Role::Cashier): TestResponse
{
    return test()->actingAs(User::factory()->create(['role' => $role]))
        ->postJson('/api/takeover', ['role' => $role->value, 'device' => $device, 'generation' => $known, 'seen' => $seen]);
}

function awaited(): array
{
    return test()->actingAs(User::factory()->create(['role' => Role::Admin]))->getJson('/api/admin/price-list')->assertOk()->json('awaited');
}

function from(string $device, array $operation): array
{
    return [...$operation, 'device' => $device];
}

test('the first device has the seat without being asked, and the second one is told who has it', function (Role $role) {
    syncFrom(TABLET_A, ['queued' => 3], role: $role)->assertOk()->assertJsonPath('seat', ['role' => $role->value, 'active' => true, 'generation' => 0]);
    $this->travel(40)->seconds();

    syncFrom(TABLET_B, role: $role)->assertOk()->assertJsonPath('seat', [
        'role' => $role->value, 'active' => false, 'generation' => 0, 'since_ago' => 40_000, 'seen_ago' => 40_000, 'queued' => 3,
    ]);
    // The same device that comes back takes nobody's place.
    syncFrom(TABLET_A, role: $role)->assertJsonPath('seat.active', true)->assertJsonPath('seat.generation', 0);
})->with([Role::Cashier, Role::Operator]);

test('the cashier and the operator have a seat each, also on the same device', function () {
    syncFrom(TABLET_A)->assertJsonPath('seat.active', true);
    syncFrom(TABLET_A, role: Role::Operator)->assertJsonPath('seat.active', true);
    syncFrom(TABLET_B, role: Role::Operator)->assertJsonPath('seat.active', false);
});

test('each takeover has the next generation, and the device that was replaced is told', function () {
    syncFrom(TABLET_A);
    takeOver(TABLET_B, 0, 0)->assertOk()->assertJsonPath('seat', ['role' => 'cashier', 'active' => true, 'generation' => 1]);
    syncFrom(TABLET_A, ['generation' => 0, 'holding' => true])->assertJsonPath('seat.active', false)->assertJsonPath('seat.generation', 1);

    takeOver(TABLET_A, 1, 1)->assertOk()->assertJsonPath('seat.generation', 2);
    syncFrom(TABLET_B, ['generation' => 1, 'holding' => true])->assertJsonPath('seat.active', false)->assertJsonPath('seat.generation', 2);
});

test('a takeover sent again after a lost answer changes nothing', function () {
    syncFrom(TABLET_A);
    foreach (range(1, 3) as $_) {
        takeOver(TABLET_B, 0, 0)->assertOk()->assertJsonPath('seat.generation', 1);
    }
});

test('who was told about a device that is no longer at work is asked again', function () {
    syncFrom(TABLET_A);
    takeOver(TABLET_B, 0, 0)->assertOk();
    takeOver(TABLET_C, 0, 0)->assertConflict()->assertJsonPath('seat.active', false)->assertJsonPath('seat.generation', 1);
    // The answer to B was lost, and in the meantime C has taken its place.
    takeOver(TABLET_C, 1, 1)->assertOk();
    takeOver(TABLET_B, 0, 0)->assertConflict()->assertJsonPath('seat.generation', 2);
    syncFrom(TABLET_C)->assertJsonPath('seat.active', true);
});

test('only who works there can take over, and for their own role', function () {
    test()->postJson('/api/takeover', [])->assertUnauthorized();
    takeOver(TABLET_A, null, null, Role::Admin)->assertForbidden();
    $cashier = User::factory()->create();
    $this->actingAs($cashier)->postJson('/api/takeover', ['role' => 'operator', 'device' => TABLET_A, 'generation' => null, 'seen' => null])->assertForbidden();
    $this->actingAs($cashier)->postJson('/api/takeover', ['role' => 'cashier', 'device' => 'x', 'generation' => null, 'seen' => null])->assertUnprocessable();
    expect(DB::table('seats')->count())->toBe(0);
});

test('a server gone back to a backup never brings a generation back', function () {
    syncFrom(TABLET_A);
    takeOver(TABLET_B, 0, 0);
    takeOver(TABLET_A, 1, 1);
    takeOver(TABLET_C, 2, 2)->assertJsonPath('seat.generation', 3);
    // As it was before the last two takeovers.
    DB::table('seats')->where('device', TABLET_C)->delete();
    DB::table('seats')->where('device', TABLET_A)->update(['generation' => 0, 'replaced_at' => 1]);
    DB::table('seats')->where('device', TABLET_B)->update(['replaced_at' => null]);

    // Who knows to have been replaced does not get the seat back by itself.
    syncFrom(TABLET_A, ['generation' => 3, 'holding' => false])->assertJsonPath('seat.active', false);
    syncFrom(TABLET_C, ['generation' => 3, 'holding' => true])->assertJsonPath('seat.active', true)->assertJsonPath('seat.generation', 3);
    syncFrom(TABLET_B, ['generation' => 1, 'holding' => true])->assertJsonPath('seat.active', false)->assertJsonPath('seat.generation', 3);
});

test('after a backup the next generation is above every one ever heard of', function () {
    syncFrom(TABLET_A);
    // From the device that takes over, or from the operations in the log.
    takeOver(TABLET_B, 6, 0)->assertOk()->assertJsonPath('seat.generation', 7);
    $evening = opening();
    syncFrom(TABLET_B, operations: [$evening, from(TABLET_B, closing($evening['id'], 1, ['generation' => 9]))])->assertOk();
    takeOver(TABLET_A, 7, 7)->assertOk()->assertJsonPath('seat.generation', 10);
});

test('the one the server believes at work, but that knows to have been replaced, can take its place again', function () {
    syncFrom(TABLET_A);
    syncFrom(TABLET_A, ['generation' => 5, 'holding' => false])->assertJsonPath('seat.generation', 0);
    takeOver(TABLET_A, 5, null)->assertOk()->assertJsonPath('seat.generation', 6);
});

test('with the seats lost, a device that was replaced does not get one without asking', function () {
    syncFrom(TABLET_A, ['generation' => 4, 'holding' => false])->assertOk()->assertJsonMissingPath('seat');
    syncFrom(TABLET_B, ['generation' => 4, 'holding' => true])->assertJsonPath('seat.active', true)->assertJsonPath('seat.generation', 4);
});

test('what a replaced device still has to send is stored, and pointed out once without personal data', function () {
    $evening = from(TABLET_A, opening());
    $sent = from(TABLET_A, order($evening['id']));
    syncFrom(TABLET_A, operations: [$evening, $sent]);
    takeOver(TABLET_B, 0, 0);
    $late = from(TABLET_A, order($evening['id'], ['number' => 2, 'customer' => 'Zoë', 'note' => 'celiaca']));

    foreach (range(1, 2) as $_) {
        // The first two are only sent again, after a lost answer.
        syncFrom(TABLET_A, ['generation' => 0, 'holding' => true], [$evening, $sent, $late])->assertOk()
            ->assertJson(['accepted' => [$evening['id'], $sent['id'], $late['id']], 'refused' => []]);
    }
    expect(DB::table('orders')->pluck('number')->sort()->values()->all())->toBe([1, 2]);
    expect(anomalies())->toBe([['replaced-device', ['id' => $late['id'], 'type' => 'order.create', 'device' => TABLET_A]]]);
});

test('the device at work sends again what the one before it had made: nothing to point out', function () {
    syncFrom(TABLET_A);
    takeOver(TABLET_B, 0, 0);
    $evening = from(TABLET_A, opening());
    syncFrom(TABLET_B, ['generation' => 1, 'holding' => true], [$evening, from(TABLET_A, order($evening['id']))])->assertJsonCount(2, 'accepted');

    expect(anomalies())->toBe([]);
});

test('an app that does not know of the seats goes on as before, and has one from its first operation', function () {
    $evening = from(TABLET_A, opening());
    send([$evening])->assertOk()->assertJsonMissingPath('seat')->assertJson(['accepted' => [$evening['id']]]);
    // So another device has to ask before taking its place.
    syncFrom(TABLET_B)->assertJsonPath('seat.active', false);
    takeOver(TABLET_B, 0, 0)->assertOk();

    $late = from(TABLET_A, order($evening['id']));
    send([$late])->assertOk()->assertJson(['accepted' => [$late['id']]]);
    // Once updated it is told.
    syncFrom(TABLET_A)->assertJsonPath('seat.active', false);
    // One that has never had a seat is not one that was replaced.
    send([from(TABLET_C, order($evening['id'], ['number' => 3]))])->assertJsonCount(1, 'accepted');
    expect(anomalies())->toBe([['replaced-device', ['id' => $late['id'], 'type' => 'order.create', 'device' => TABLET_A]]]);
});

test('something wrong in what a device says of itself never stops its orders', function (mixed $seat) {
    $evening = opening();
    $this->actingAs(User::factory()->create())
        ->postJson('/api/sync', ['cursor' => 0, 'role' => 'cashier', 'operations' => [$evening], 'seat' => $seat])
        ->assertOk()->assertJson(['accepted' => [$evening['id']]])->assertJsonMissingPath('seat');
})->with([null, 'x', [[]], [['role' => 'operator', 'device' => TABLET_A]], [['role' => 'cashier', 'device' => 5]], [['role' => 'cashier', 'device' => TABLET_A, 'generation' => -1]]]);

test('a problem with the seats never stops an order', function () {
    $evening = opening();
    $order = order($evening['id']);
    $broken = true;
    DB::beforeExecuting(function (string $sql) use (&$broken) {
        if ($broken && str_contains($sql, 'from `seats`')) {
            $broken = false;
            throw new RuntimeException('Seats not available');
        }
    });
    syncFrom(TABLET_A, operations: [$evening, $order])->assertOk()->assertJson(['accepted' => [$evening['id'], $order['id']]])->assertJsonMissingPath('seat');
});

test('the operator counts as connected only through the device at work', function () {
    syncFrom(TABLET_A, role: Role::Operator);
    takeOver(TABLET_B, 0, 0, Role::Operator);
    $this->travel(60)->seconds();
    syncFrom(TABLET_A, ['generation' => 0, 'holding' => true], role: Role::Operator);
    syncFrom(TABLET_A)->assertJsonPath('operator_seen_ago', 60_000);

    syncFrom(TABLET_B, ['generation' => 1, 'holding' => true], role: Role::Operator);
    syncFrom(TABLET_A)->assertJsonPath('operator_seen_ago', 0);
});

test('who counts is told of a replaced cashier until it has nothing left to send', function () {
    $evening = from(TABLET_A, opening());
    syncFrom(TABLET_A, ['queued' => 3], [$evening]);
    $this->travel(20)->seconds();
    takeOver(TABLET_B, 0, 0);
    $this->travel(5)->seconds();
    $expected = ['role' => 'cashier', 'replaced_ago' => 5000, 'seen_ago' => 25_000, 'queued' => 2];

    expect(awaited())->toHaveCount(1)->and(awaited()[0])->toMatchArray($expected);
    syncFrom(TABLET_C, role: Role::Operator)->assertJsonPath('awaited.0', awaited()[0]);
    syncFrom(TABLET_B, ['generation' => 1, 'holding' => true])->assertJsonMissingPath('awaited');
    // Also when the cache has been emptied.
    Cache::flush();
    expect(awaited()[0])->toMatchArray($expected);

    // It did not know yet, so it may have confirmed another order in the meantime.
    syncFrom(TABLET_A, ['generation' => 0, 'holding' => true, 'queued' => 0]);
    expect(awaited())->toHaveCount(1);
    // It may have to send again what the server has lost.
    syncFrom(TABLET_A, ['generation' => 1, 'holding' => false]);
    syncFrom(TABLET_A, ['generation' => 1, 'holding' => false, 'queued' => 1]);
    expect(awaited())->toHaveCount(1)->and(awaited()[0])->toMatchArray(['seen_ago' => 0, 'queued' => 1]);
    syncFrom(TABLET_A, ['generation' => 1, 'holding' => false, 'queued' => 1], [from(TABLET_A, order($evening['id']))]);
    expect(awaited())->toBe([]);
});

test('a device that will never come back is no longer waited for once the admin says so', function () {
    syncFrom(TABLET_A, role: Role::Operator);
    takeOver(TABLET_B, 0, 0, Role::Operator);
    [$lost] = awaited();
    $this->actingAs(User::factory()->create())->postJson("/api/admin/awaited/{$lost['id']}/dismiss")->assertForbidden();
    $this->actingAs(User::factory()->create(['role' => Role::Admin]))
        ->postJson("/api/admin/awaited/{$lost['id']}/dismiss")->assertOk()->assertJsonPath('awaited', []);

    // Nor is the one at work touched.
    $this->postJson('/api/admin/awaited/'.DB::table('seats')->where('device', TABLET_B)->value('id').'/dismiss')->assertOk();
    takeOver(TABLET_A, 1, 1, Role::Operator)->assertOk();
    expect(awaited())->toHaveCount(1);
});

test('the admin has no seat, and works from as many devices as they like', function () {
    foreach (range(1, 2) as $_) {
        $this->actingAs(User::factory()->create(['role' => Role::Admin]))->getJson('/api/admin/price-list')->assertOk();
    }
    expect(DB::table('seats')->count())->toBe(0);
});

test('the generation goes through the log as it was sent, and an operation that has lost it on an older server is still the same', function () {
    $evening = opening();
    $closing = closing($evening['id'], 1, ['generation' => 2]);
    send([$evening, $closing])->assertOk();
    $entries = array_column($this->actingAs(User::factory()->create())
        ->postJson('/api/sync', ['cursor' => 0, 'types' => ['evening.open', 'evening.close']])->json('entries'), 'data');
    expect($entries[0])->not->toHaveKey('generation')->and($entries[1]['generation'])->toBe(2);

    unset($closing['generation']);
    send([$closing])->assertJsonCount(1, 'accepted');
    expect(anomalies())->toBe([]);
});

test('a device that has never had the seat but still has something to send is waited for, until it has sent it', function () {
    syncFrom(TABLET_A);
    $evening = from(TABLET_B, opening());
    $left = ['role' => 'cashier', 'replaced_ago' => null, 'seen_ago' => 0, 'queued' => 6, 'refused' => 0];
    syncFrom(TABLET_B, ['queued' => 7], [$evening])->assertJsonPath('seat.active', false);
    expect(awaited())->toHaveCount(1)->and(awaited()[0])->toMatchArray($left);
    syncFrom(TABLET_C, role: Role::Operator)->assertJsonPath('awaited.0', awaited()[0]);
    Cache::flush();
    expect(awaited()[0])->toMatchArray($left);
    // It changes nothing for the one at work, and it is not one that was replaced.
    syncFrom(TABLET_A, ['generation' => 0, 'holding' => true])->assertJsonPath('seat.active', true);
    send([from(TABLET_B, order($evening['id']))])->assertJsonCount(1, 'accepted');
    expect(array_column(anomalies(), 0))->toBe(['replaced-device']);

    syncFrom(TABLET_B, ['generation' => 0, 'holding' => false, 'queued' => 0]);
    expect(awaited())->toBe([]);
    // With nothing left it is nobody to wait for.
    syncFrom(TABLET_C, ['queued' => 1], [from(TABLET_C, order($evening['id'], ['number' => 2]))]);
    syncFrom(TABLET_C, ['generation' => 0, 'holding' => false, 'queued' => 0]);
    expect(awaited())->toBe([]);
});

test('the admin can stop waiting also for one that has never had the seat, and it can still take it', function () {
    syncFrom(TABLET_A);
    syncFrom(TABLET_B, ['queued' => 7]);
    $this->actingAs(User::factory()->create(['role' => Role::Admin]))->postJson('/api/admin/awaited/'.awaited()[0]['id'].'/dismiss')->assertOk();
    syncFrom(TABLET_B, ['generation' => 0, 'holding' => false, 'queued' => 7]);
    expect(awaited())->toBe([]);

    takeOver(TABLET_B, 0, 0)->assertOk()->assertJsonPath('seat.generation', 1);
    takeOver(TABLET_A, 1, 1)->assertOk();
    expect(array_column(awaited(), 'replaced_ago'))->toBe([0]);
});

test('a replaced device whose operations were refused is waited for: they can be tried again', function () {
    $evening = from(TABLET_A, opening());
    syncFrom(TABLET_A);
    takeOver(TABLET_B, 0, 0);
    syncFrom(TABLET_A, ['generation' => 1, 'holding' => false, 'queued' => 2, 'refused' => 0], [$evening, [...from(TABLET_A, order($evening['id'])), 'at' => 'x']])
        ->assertJsonCount(1, 'refused');
    expect(awaited())->toHaveCount(1)->and(awaited()[0])->toMatchArray(['queued' => 0, 'refused' => 1]);
    syncFrom(TABLET_A, ['generation' => 1, 'holding' => false, 'queued' => 0, 'refused' => 1]);
    expect(awaited())->toHaveCount(1);
    syncFrom(TABLET_A, ['generation' => 1, 'holding' => false, 'queued' => 0, 'refused' => 0]);
    expect(awaited())->toBe([]);
});

describe('an older app on the device at work after a takeover', function () {
    beforeEach(function () {
        $this->product = Product::factory()->create()->id;
        $this->evening = from(TABLET_A, opening());
        $this->order = from(TABLET_A, order($this->evening['id']));
        syncFrom(TABLET_A, operations: [$this->evening, $this->order]);
        syncFrom(TABLET_A, role: Role::Operator);
        foreach ([Role::Cashier, Role::Operator] as $role) {
            takeOver(TABLET_B, 0, 0, $role)->assertOk();
        }
        // What it had decided with the newer app.
        syncFrom(TABLET_B, ['generation' => 1, 'holding' => true], [from(TABLET_B, reopening($this->evening['id'], 2, ['generation' => 1]))]);
        syncFrom(TABLET_B, ['generation' => 1, 'holding' => true], [
            from(TABLET_B, status($this->order['id'], 'preparing', 1, ['generation' => 1])),
            from(TABLET_B, productStatus($this->product, 'sold_out', 1) + ['generation' => 1]),
        ], Role::Operator);
        $this->state = fn () => [
            DB::table('evenings')->value('closed'), DB::table('orders')->value('status'), DB::table('product_states')->value('status'),
        ];
    });

    test('goes on deciding, and everybody is told the generation the server has given', function () {
        $closing = from(TABLET_B, closing($this->evening['id'], 3));
        $decisions = [from(TABLET_B, status($this->order['id'], 'ready', 2)), from(TABLET_B, load($this->product, 5, 2))];
        foreach (range(1, 2) as $_) {
            send([$closing])->assertJson(['accepted' => [$closing['id']]]);
            send($decisions, Role::Operator)->assertJsonCount(2, 'accepted');
        }
        expect(($this->state)())->toBe([1, 'ready', 'available']);
        foreach ([$closing, ...$decisions] as $operation) {
            expect(json_decode(DB::table('sync_log')->where('operation_id', $operation['id'])->value('data'), true))->toEqual([...$operation, 'generation' => 1]);
        }
        expect(anomalies())->toBe([]);

        // An old one that arrives late does not prevail over them.
        syncFrom(TABLET_B, ['generation' => 1, 'holding' => true], [from(TABLET_B, productStatus($this->product, 'sold_out', 1) + ['generation' => 1])], Role::Operator);
        expect(($this->state)())->toBe([1, 'ready', 'available']);
    });

    test('but not in place of another device, nor for what a newer app had made before', function () {
        send([from(TABLET_A, closing($this->evening['id'], 3))]);
        send([from(TABLET_A, status($this->order['id'], 'ready', 2))], Role::Operator);
        syncFrom(TABLET_B, ['generation' => 1, 'holding' => true], [from(TABLET_B, load($this->product, 5, 2))], Role::Operator);
        expect(($this->state)())->toBe([0, 'preparing', 'sold_out']);
    });
});

test('with the seats lost, who asks without knowing of anybody gets one again', function () {
    syncFrom(TABLET_A);
    takeOver(TABLET_B, 0, 0);
    DB::table('seats')->delete();
    syncFrom(TABLET_A, ['generation' => 1, 'holding' => false])->assertJsonMissingPath('seat');
    takeOver(TABLET_A, 1, 1)->assertConflict()->assertJsonPath('seat', null);
    takeOver(TABLET_A, 1, null)->assertOk()->assertJsonPath('seat', ['role' => 'cashier', 'active' => true, 'generation' => 2]);
});
