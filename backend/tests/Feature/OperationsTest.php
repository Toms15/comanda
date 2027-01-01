<?php

use App\Enums\Role;
use App\Models\Category;
use App\Models\Product;
use App\Models\User;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/** The malformed examples: a valid operation with something set to a wrong value or left out. */
function malformedOperations(): iterable
{
    ['bases' => $bases, 'cases' => $cases] = shared('malformed-operations');
    foreach ($cases as $case) {
        $operation = $bases[$case['base']];
        foreach ($case['set'] ?? [] as $path => $value) {
            Arr::set($operation, $path, $value);
        }
        Arr::forget($operation, $case['unset'] ?? []);
        if (isset($case['repeat_line'])) {
            $operation['data']['lines'] = array_fill(0, $case['repeat_line'], $operation['data']['lines'][0]);
        }
        yield $case['name'] => [$operation];
    }
}

/** What the server has understood, in the shape of the shared examples. */
function serverState(): array
{
    $lines = DB::table('order_lines')->orderBy('position')->get()->groupBy('order_id');

    return [
        'evenings' => DB::table('evenings')->orderBy('id')->get(['id', 'first_number', 'opened_at', 'closed'])
            ->map(fn ($row) => [...(array) $row, 'closed' => (bool) $row->closed])->all(),
        'orders' => DB::table('orders')->whereNotNull('number')->orderBy('id')->get()->map(fn ($order) => [
            'id' => $order->id,
            'evening_id' => $order->evening_id,
            'number' => $order->number,
            'customer' => $order->customer,
            'note' => $order->note,
            'confirmed_at' => $order->confirmed_at,
            'lines' => $lines[$order->id]->map(fn ($line) => [
                'product_id' => $line->product_id,
                'name' => $line->name,
                'price_cents' => $line->price_cents,
                'quantity' => $line->quantity,
            ])->all(),
            'received_at' => $order->received_at,
            'status' => $order->status,
            'status_at' => $order->status_at,
            'cancellation' => $order->cancelled_at === null ? null : [
                'at' => $order->cancelled_at,
                'restock' => (bool) $order->cancel_restock,
                'reason' => $order->cancel_reason,
                'money' => $order->resolved_money ?? $order->cancel_money,
            ],
        ])->all(),
    ];
}

function loggedOperations(): array
{
    return DB::table('sync_log')->where('type', 'operation')->orderBy('id')->pluck('data')
        ->map(fn ($data) => json_decode($data, true))->all();
}

test('the result is the same in every order of arrival', function (array $operations, array $expected) {
    sendEach($operations);

    // Which evening is in progress is up to the devices.
    expect(serverState())->toEqual(Arr::except($expected, 'current_evening'));
})->with(function () {
    foreach (shared('merge-cases') as $case) {
        foreach (permutations($case['operations']) as $index => $operations) {
            yield "{$case['name']} #$index" => [$operations, $case['expected']];
        }
    }
});

test('a malformed operation is refused with its reason, and the others go through', function (array $operation) {
    $evening = opening();
    $order = order($evening['id']);

    send([$evening, $operation, $order])->assertOk()->assertJson([
        'accepted' => [$evening['id'], $order['id']],
        'refused' => [['id' => $operation['id'], 'reason' => 'malformed']],
    ]);

    expect(loggedOperations())->toEqual([$evening, $order]);
})->with(malformedOperations(...));

test('something that is not even an operation is refused', function (mixed $operation) {
    send([$operation])->assertOk()->assertJson(['accepted' => [], 'refused' => [['id' => null, 'reason' => 'malformed']]]);
})->with([null, 1, 'text', [[]], [['id' => 5]]]);

test('each role can only send its own types of operation', function (array $operation, Role $author) {
    $other = $author === Role::Cashier ? Role::Operator : Role::Cashier;

    send([$operation], $other)->assertOk()->assertJson(['accepted' => [], 'refused' => [['id' => $operation['id'], 'reason' => 'role']]]);
    expect(loggedOperations())->toBe([]);

    send([$operation], $author)->assertOk()->assertJson(['accepted' => [$operation['id']], 'refused' => []]);
})->with([
    'evening.open' => fn () => [opening(), Role::Cashier],
    'evening.close' => fn () => [closing((string) Str::uuid()), Role::Cashier],
    'evening.reopen' => fn () => [reopening((string) Str::uuid()), Role::Cashier],
    'order.create' => fn () => [order((string) Str::uuid()), Role::Cashier],
    'order.cancel' => fn () => [cancel((string) Str::uuid()), Role::Cashier],
    'order.resolve' => fn () => [outcome((string) Str::uuid(), 'kept'), Role::Cashier],
    'order.received' => fn () => [operation('order.received', ['order_id' => (string) Str::uuid()]), Role::Operator],
    'order.status' => fn () => [status((string) Str::uuid(), 'preparing', 1), Role::Operator],
    'stock.movement' => fn () => [load(1, 10), Role::Operator],
    'product.status' => fn () => [productStatus(1, 'reworking', 1), Role::Operator],
    'stock.adjustment' => fn () => [adjustment(1, -3), Role::Operator],
]);

test('operations of a device that has not noticed a change of user are not even looked at', function () {
    $this->actingAs(User::factory()->create(['role' => Role::Operator]))
        ->postJson('/api/sync', ['cursor' => 0, 'role' => 'cashier', 'operations' => [opening()]])->assertForbidden();

    expect(loggedOperations())->toBe([]);
});

test('the same order sent again is confirmed and counts once', function () {
    $evening = opening();
    $order = order($evening['id']);
    send([$evening, $order])->assertOk();

    // As after a lost answer, with the fields in another order.
    $again = [...$order, 'data' => array_reverse($order['data'], true)];
    send([$evening, $again, $again])->assertOk()->assertJson(['accepted' => [$evening['id'], $order['id'], $order['id']], 'refused' => []]);

    expect(loggedOperations())->toEqual([$evening, $order]);
    expect(serverState()['orders'])->toHaveCount(1);
    expect(DB::table('order_lines')->count())->toBe(1);
    expect(anomalies())->toBe([]);
});

test('the same id with different content is confirmed, but the original stays and an anomaly is recorded once', function (array $data, array $more) {
    $evening = opening();
    $order = order($evening['id']);
    send([$evening, $order])->assertOk();
    $before = serverState();

    $changed = [...$order, 'data' => array_replace_recursive($order['data'], $data), ...$more];
    foreach ([1, 2] as $_) {
        send([$changed])->assertOk()->assertJson(['accepted' => [$order['id']], 'refused' => []]);
    }

    expect(serverState())->toEqual($before);
    expect(loggedOperations())->toEqual([$evening, $order]);
    expect(array_column(anomalies(), 0))->toBe(['content-mismatch']);
    expect(anomalies()[0][1]['id'])->toBe($order['id']);
    expect(DB::table('anomalies')->value('data'))->not->toContain('Mario');
})->with([
    'number' => [['number' => 2], []],
    'price' => [['lines' => [['price_cents' => 101]]], []],
    'time' => [[], ['at' => 1786730400001]],
]);

test('an id already used by another type of operation is an anomaly', function () {
    $evening = opening();
    send([$evening])->assertOk();
    send([[...order((string) Str::uuid()), 'id' => $evening['id']]])->assertOk()->assertJson(['accepted' => [$evening['id']]]);

    expect(serverState()['orders'])->toBe([]);
    expect(array_column(anomalies(), 0))->toBe(['content-mismatch']);
});

test('name and note do not count as content, because they can be removed later', function (array $first, array $again) {
    $order = order((string) Str::uuid(), $first);
    send([$order])->assertOk();
    send([[...$order, 'data' => [...order('', [])['data'], 'evening_id' => $order['data']['evening_id'], ...$again]]])->assertOk();

    expect(serverState()['orders'][0])->toMatchArray(['customer' => 'Mario', 'note' => $first['note'] ?? null]);
    expect(array_column(anomalies(), 0))->toBe(['unknown-evening']);
})->with([
    'another name' => [[], ['customer' => 'Luigi']],
    'another note' => [['note' => 'Senza cipolla'], ['note' => 'Allergia']],
    'the note removed' => [['note' => 'Senza cipolla'], []],
    'a note where there was none' => [[], ['note' => 'Senza cipolla']],
]);

test('a note never ends up among the anomalies', function () {
    $order = order((string) Str::uuid(), ['note' => 'Segretissima']);
    send([$order])->assertOk();
    send([[...$order, 'at' => 1]])->assertOk();

    expect(array_column(anomalies(), 0))->toBe(['unknown-evening', 'content-mismatch']);
    expect(DB::table('anomalies')->pluck('data')->join(''))->not->toContain('Segretissima');
});

test('an order of an unknown evening is stored, and the evening is completed later', function () {
    $evening = opening(41);
    $order = order($evening['id'], ['number' => 41]);

    send([$order])->assertOk()->assertJson(['accepted' => [$order['id']]]);
    expect(serverState()['evenings'])->toBe([['id' => $evening['id'], 'first_number' => null, 'opened_at' => null, 'closed' => false]]);
    expect(anomalies())->toEqual([['unknown-evening', ['evening_id' => $evening['id'], 'order_id' => $order['id']]]]);

    send([$evening])->assertOk();
    expect(serverState()['evenings'])->toBe([['id' => $evening['id'], 'first_number' => 41, 'opened_at' => $evening['at'], 'closed' => false]]);
});

test('an order is never refused for its number, its products or its prices, only reported', function () {
    $active = Product::factory()->create(['price_cents' => 100]);
    $inactive = Product::factory()->create(['active' => false]);
    $hidden = Product::factory()->for(Category::factory()->create(['active' => false]))->create();
    $evening = opening();
    $line = fn (int $id) => ['product_id' => $id, 'name' => 'Vecchio nome', 'price_cents' => 1, 'quantity' => 1];
    $first = order($evening['id'], ['lines' => [$line($active->id)]]);
    $second = order($evening['id'], ['lines' => [$line($active->id), $line($inactive->id), $line($hidden->id), $line(999_999)]]);

    send([$evening, $first, $second])->assertOk()->assertJson(['accepted' => [$evening['id'], $first['id'], $second['id']], 'refused' => []]);

    expect(serverState()['orders'])->toHaveCount(2);
    $pair = [$first['id'], $second['id']];
    sort($pair);
    expect(anomalies())->toEqual([
        ['duplicate-number', ['number' => 1, 'order_ids' => $pair]],
        ['not-on-sale', ['order_id' => $second['id'], 'product_ids' => [$inactive->id, $hidden->id, 999_999]]],
    ]);
});

test('two orders with the same number are an anomaly only while both customers are waiting', function (array $statuses, bool $reported) {
    $evening = opening();
    $first = order($evening['id']);
    $second = order($evening['id']);
    send([$evening, $first])->assertOk();
    foreach ($statuses as $index => [$which, $status]) {
        send([status([$first, $second][$which]['id'], $status, $index + 1)], Role::Operator)->assertOk();
    }
    send([$second])->assertOk()->assertJson(['accepted' => [$second['id']]]);

    expect(serverState()['orders'])->toHaveCount(2);
    expect(array_column(anomalies(), 0))->toBe($reported ? ['duplicate-number'] : []);
})->with([
    'the other is ready' => [[[0, 'ready']], true],
    'the other is delivered' => [[[0, 'delivered']], false],
    'the other was delivered by mistake' => [[[0, 'delivered'], [0, 'ready']], true],
    'this one is already delivered' => [[[1, 'delivered']], false],
]);

test('two orders seen open together with the same number are one anomaly, whatever comes later or again', function (array $statuses) {
    $evening = opening();
    $first = order($evening['id']);
    // Of another evening: who is still waiting has no evening.
    $second = order(opening()['id']);
    sendEach([$evening, $first]);
    $changes = array_map(fn (array $change, int $index) => status([$first, $second][$change[0]]['id'], $change[1], $index + 1), $statuses, array_keys($statuses));
    $middle = array_search([1, 'created'], $statuses, true);
    unset($changes[$middle]);
    $all = [...array_slice($changes, 0, $middle), $second, ...array_slice($changes, $middle)];
    sendEach($all);
    sendEach($all);

    $pair = [$first['id'], $second['id']];
    sort($pair);
    $duplicates = array_values(array_filter(anomalies(), fn (array $anomaly) => $anomaly[0] === 'duplicate-number'));
    expect($duplicates)->toEqual([['duplicate-number', ['number' => 1, 'order_ids' => $pair]]]);
})->with([
    'the other is delivered later' => [[[1, 'created'], [0, 'delivered']]],
    'this one is delivered later' => [[[1, 'created'], [1, 'delivered']]],
    'the other had been delivered by mistake' => [[[0, 'delivered'], [1, 'created'], [0, 'ready']]],
    'this one had been delivered by mistake' => [[[1, 'delivered'], [1, 'created'], [1, 'preparing']]],
    'delivered by mistake again and again' => [[[1, 'created'], [0, 'delivered'], [0, 'ready'], [0, 'delivered'], [0, 'new']]],
]);

test('a cancelled order gives its number back', function (Closure $arrival, int $reported) {
    $evening = opening();
    [$first, $second] = [order($evening['id']), order($evening['id'])];
    sendEach([$evening, ...$arrival($first, $second)]);

    expect(array_column(anomalies(), 0))->toBe(array_fill(0, $reported, 'duplicate-number'));
})->with([
    'cancelled before the other' => [fn ($a, $b) => [$a, cancel($a['id']), $b], 0],
    'cancelled before it arrives' => [fn ($a, $b) => [$a, cancel($b['id']), $b], 0],
    'cancelled when both were already waiting' => [fn ($a, $b) => [$a, $b, cancel($a['id'])], 1],
    'delivered by mistake after having been cancelled' => [fn ($a, $b) => [$a, cancel($a['id']), $b, status($a['id'], 'delivered', 1), status($a['id'], 'ready', 2)], 0],
    'the other delivered by mistake' => [fn ($a, $b) => [$a, status($a['id'], 'delivered', 1), $b, cancel($b['id']), status($a['id'], 'ready', 2)], 0],
]);

test('two cashiers cancelling the same order leave one cancellation: the first to arrive, and an anomaly if they disagree', function (array $first, array $other, int $anomalies) {
    $order = order((string) Str::uuid());
    sendEach([$order, cancel($order['id'], $first)]);
    $before = serverState();
    sendEach([cancel($order['id'], $other, ['at' => 5, 'device' => 'd0000000-0000-4000-8000-000000000009'])]);

    expect(serverState())->toEqual($before);
    expect(array_count_values(array_column(anomalies(), 0))['content-mismatch'] ?? 0)->toBe($anomalies);
    expect(DB::table('anomalies')->pluck('data')->join(''))->not->toContain('Segret');
})->with([
    'the same choices at another time' => [['restock' => true], ['restock' => true], 0],
    'another reason' => [['reason' => 'Segreto'], ['reason' => 'Segretissimo'], 0],
    'another choice about the stock' => [['restock' => true, 'reason' => 'Segreto'], ['restock' => false, 'reason' => 'Segretissimo'], 1],
    'another outcome of the money' => [['money' => 'kept'], ['money' => 'refunded'], 1],
]);

test('two different words on the money are an anomaly, whichever comes first', function (bool $resolveFirst) {
    $order = order((string) Str::uuid());
    $said = [cancel($order['id'], ['money' => 'kept', 'reason' => 'Segreto']), outcome($order['id'], 'refunded')];
    sendEach([$order, ...($resolveFirst ? array_reverse($said) : $said)]);
    sendEach([outcome($order['id'], 'kept', ['at' => 1])]);

    expect(serverState()['orders'][0]['cancellation']['money'])->toBe('refunded');
    expect(array_column(anomalies(), 0))->toBe(['unknown-evening', 'money-mismatch', 'content-mismatch']);
    expect(anomalies()[1][1])->toBe(['order_id' => $order['id']]);
})->with([false, true]);

test('the reason of a cancellation the server cannot save never ends up in the log', function () {
    $order = order((string) Str::uuid());
    $broken = cancel($order['id'], ['reason' => 'Segretissimo']);
    $failing = true;
    DB::listen(function ($query) use ($broken, &$failing) {
        if ($failing && str_starts_with($query->sql, 'select `data` from `sync_log`') && $query->bindings === [$broken['id']]) {
            $failing = false;
            DB::table('sync_log')->insert(['type' => 'operation', 'data' => '{}', 'operation_id' => $broken['id']]);
        }
    });
    $log = logFileOf(fn () => send([$order, $broken])->assertOk()->assertJson(['accepted' => [$order['id']], 'refused' => []]));

    expect($log)->toContain($broken['id'])->not->toContain('Segretissimo');
    expect(serverState()['orders'][0]['cancellation'])->toBeNull();
});

test('an order that arrives after the closing is stored and reported once, without the name or the note', function () {
    $evening = opening();
    [$before, $late] = [order($evening['id']), order($evening['id'], ['number' => 2, 'customer' => 'Zoe', 'note' => 'Allergia'])];
    sendEach([$evening, $before, closing($evening['id']), $before, $late, $late]);

    expect(DB::table('orders')->whereNotNull('number')->count())->toBe(2);
    expect(anomalies())->toBe([['order-after-close', ['order_id' => $late['id'], 'evening_id' => $evening['id']]]]);
});

test('an order sent before the closing, or after a reopening, is no anomaly, even in the same request', function () {
    $evening = opening();
    [$first, $second] = [order($evening['id']), order($evening['id'], ['number' => 2])];
    $operations = [$evening, $first, closing($evening['id']), reopening($evening['id']), $second, closing($evening['id'], 3)];
    send($operations)->assertOk()->assertJson(['accepted' => array_column($operations, 'id'), 'refused' => []]);

    expect(anomalies())->toBe([]);
    expect((bool) DB::table('evenings')->value('closed'))->toBeTrue();
});

test('an order of an evening known only from its closing is stored and reported', function () {
    $evening = opening();
    $order = order($evening['id']);
    sendEach([closing($evening['id']), $order, $evening]);

    expect(array_column(anomalies(), 0))->toBe(['order-after-close']);
    expect((bool) DB::table('evenings')->value('closed'))->toBeTrue();
});

test('an evening is opened or reopened even if another one is open: it has already happened', function () {
    [$first, $second] = [opening(), opening(50)];
    sendEach([$first, closing($first['id']), $second, reopening($first['id'])]);

    expect(DB::table('evenings')->where('closed', false)->count())->toBe(2);
});

test('an app that does not know closings keeps working, and is not told about them', function () {
    $evening = opening();
    sendEach([$evening, closing($evening['id']), reopening($evening['id'])]);

    $entries = send([order($evening['id'])], Role::Cashier)->json('entries');
    expect(array_column(array_column($entries, 'data'), 'type'))->not->toContain('evening.close', 'evening.reopen');
});

test('an app that does not know cancellations keeps working, and is not told about them', function () {
    $order = order((string) Str::uuid());
    sendEach([$order, cancel($order['id']), outcome($order['id'], 'kept')]);
    $types = ['evening.open', 'order.create', 'order.received', 'order.status', 'stock.movement', 'product.status'];
    $page = $this->actingAs(User::factory()->create(['role' => Role::Operator]))->postJson('/api/sync', ['cursor' => 0, 'types' => $types])->assertOk()->json();

    expect(array_column(array_column($page['entries'], 'data'), 'type'))->toBe(['order.create']);
});

test('going back from delivered is not an anomaly if the other order is over, or if an older state arrives late', function () {
    $evening = opening();
    [$first, $second] = [order($evening['id']), order($evening['id'])];
    sendEach([$evening, $first, status($first['id'], 'delivered', 5), $second]);
    sendEach([status($first['id'], 'ready', 2), status($second['id'], 'delivered', 1), status($first['id'], 'ready', 6)]);
    expect(anomalies())->toBe([]);
});

test('operations reach the other device exactly as they were sent', function () {
    $evening = opening();
    $order = order($evening['id'], ['customer' => "  \u{200B}Zoë 🍺 ", 'note' => ' Senza  sale ']);
    send([$evening, $order])->assertOk();

    $page = send([], Role::Operator)->assertOk()->json();
    expect($page['entries'])->toEqual([
        ['type' => 'operation', 'data' => $evening],
        ['type' => 'operation', 'data' => $order],
    ]);
});

test('an answer includes what was just sent, so the cursor moves past it', function () {
    $evening = opening();
    $page = send([$evening])->assertOk()->json();

    expect($page['entries'])->toHaveCount(1);
    expect(send([], cursor: $page['cursor'])->json('entries'))->toBe([]);
});

test('with an unknown cursor nothing is saved: the device sends it again after the rebuild', function () {
    send([opening()], cursor: 999)->assertConflict();

    expect(loggedOperations())->toBe([]);
});

test('requests the server cannot make sense of are refused whole', function (array $body) {
    $this->actingAs(User::factory()->create())->postJson('/api/sync', ['cursor' => 0, ...$body])->assertUnprocessable();
    expect(loggedOperations())->toBe([]);
})->with([
    'operations that are not a list' => fn () => ['role' => 'cashier', 'operations' => ['a' => opening()]],
    'too many operations' => fn () => ['role' => 'cashier', 'operations' => array_fill(0, 101, opening())],
    'no role' => fn () => ['operations' => [opening()]],
]);

test('an operation the server cannot save does not stop the others, and its error never quotes the name or the note', function () {
    $evening = opening();
    $broken = order($evening['id'], ['customer' => 'Segretissimo', 'note' => 'Riservata']);
    $order = order($evening['id'], ['number' => 2]);
    // Its place in the log is taken just after looking for it: the query that fails is the one that holds the name.
    $failing = true;
    DB::listen(function ($query) use ($broken, &$failing) {
        if ($failing && str_starts_with($query->sql, 'select `data` from `sync_log`') && $query->bindings === [$broken['id']]) {
            $failing = false;
            DB::table('sync_log')->insert(['type' => 'operation', 'data' => '{}', 'operation_id' => $broken['id']]);
        }
    });
    // Neither accepted nor refused: the device keeps it.
    $log = logFileOf(fn () => send([$evening, $broken, $order])->assertOk()->assertJson(['accepted' => [$evening['id'], $order['id']], 'refused' => []]));
    expect(loggedOperations())->toEqual([$evening, $order]);
    expect($log)->toContain($broken['id'])->not->toContain('Segretissimo')->not->toContain('Riservata');

    send([$broken])->assertOk()->assertJson(['accepted' => [$broken['id']]]);
    expect(serverState()['orders'])->toHaveCount(2);
});

test('any device time is accepted, even with a wrong clock', function (int $at) {
    $order = order((string) Str::uuid(), more: ['at' => $at]);
    send([$order])->assertOk()->assertJson(['accepted' => [$order['id']]]);
    expect(serverState()['orders'][0]['confirmed_at'])->toBe($at);
})->with([0, 4102444800000, 8_640_000_000_000_000]);
