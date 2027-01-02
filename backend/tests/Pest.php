<?php

use App\Enums\OperationType;
use App\Enums\Role;
use App\Models\Product;
use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseMigrations;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use Ramsey\Uuid\Uuid;
use Tests\TestCase;

pest()->extend(TestCase::class)->use(RefreshDatabase::class)->in('Feature');

// Tests that change the schema or need other connections to see their data: no transaction around them.
pest()->extend(TestCase::class)->use(DatabaseMigrations::class)->in('Committed');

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

/** Everything the task writes to the log file, errors with their details included. */
function logFileOf(Closure $task): string
{
    $file = tempnam(sys_get_temp_dir(), 'log');
    config(['logging.default' => 'single', 'logging.channels.single.path' => $file]);
    Log::forgetChannel('single');
    $task();
    Log::forgetChannel('single');

    return tap(file_get_contents($file), fn () => unlink($file));
}

/** Examples that the client's tests read too: see frontend/src/orders.test.ts. */
function shared(string $file): array
{
    return json_decode(file_get_contents(__DIR__."/../../shared/$file.json"), true, flags: JSON_THROW_ON_ERROR);
}

function operation(string $type, array $data, array $more = []): array
{
    return [
        'id' => (string) Str::uuid(),
        'type' => $type,
        'author' => in_array($type, ['evening.open', 'evening.close', 'evening.reopen', 'order.create', 'order.cancel', 'order.resolve'], true) ? 'cashier' : 'operator',
        'device' => 'd0000000-0000-4000-8000-000000000001',
        'at' => 1786730400000,
        'data' => $data,
        ...$more,
    ];
}

function opening(int $first = 1): array
{
    return operation('evening.open', ['first_number' => $first]);
}

function closing(string $evening, int $sequence = 1, array $more = []): array
{
    return operation('evening.close', ['evening_id' => $evening, 'sequence' => $sequence], $more);
}

function reopening(string $evening, int $sequence = 2, array $more = []): array
{
    return operation('evening.reopen', ['evening_id' => $evening, 'sequence' => $sequence], $more);
}

function order(string $evening, array $data = [], array $more = []): array
{
    $product = Product::value('id') ?? Product::factory()->create()->id;

    return operation('order.create', [
        'evening_id' => $evening,
        'number' => 1,
        'customer' => 'Mario',
        'lines' => [['product_id' => $product, 'name' => 'Acqua', 'price_cents' => 100, 'quantity' => 2]],
        ...$data,
    ], $more);
}

function status(string $order, string $status, int $sequence, array $more = []): array
{
    return operation('order.status', ['order_id' => $order, 'status' => $status, 'sequence' => $sequence], $more);
}

/** Each order has one cancellation and one outcome at most, so their ids come from it. */
function cancel(string $order, array $data = [], array $more = []): array
{
    return operation('order.cancel', ['order_id' => $order, 'restock' => false, ...$data], ['id' => Uuid::uuid5($order, 'cancel')->toString(), ...$more]);
}

function outcome(string $order, string $money, array $more = []): array
{
    return operation('order.resolve', ['order_id' => $order, 'money' => $money], ['id' => Uuid::uuid5($order, 'resolve')->toString(), ...$more]);
}

function load(int $productId, int $quantity, int $sequence = 1, array $more = []): array
{
    return operation('stock.movement', ['product_id' => $productId, 'kind' => 'load', 'quantity' => $quantity, 'sequence' => $sequence], $more);
}

function correction(array $load, int $quantity): array
{
    $data = ['product_id' => $load['data']['product_id'], 'kind' => 'correction', 'quantity' => $quantity, 'corrects' => $load['id']];

    return operation('stock.movement', $data);
}

/** The n-th count of a product has one id, whoever makes it. */
function adjustment(int $productId, int $quantity, int $sequence = 1, array $more = []): array
{
    $id = Uuid::uuid5('c0a1e7d0-5f1b-4c7e-9a52-3b7f1d8e6a90', "adjustment:$productId:$sequence")->toString();

    return operation('stock.adjustment', ['product_id' => $productId, 'quantity' => $quantity, 'sequence' => $sequence], ['id' => $id, ...$more]);
}

function productStatus(int $productId, string $status, int $sequence, array $more = []): array
{
    return operation('product.status', ['product_id' => $productId, 'status' => $status, 'sequence' => $sequence, ...$more]);
}

function send(array $operations, Role $role = Role::Cashier, int $cursor = 0): TestResponse
{
    return test()->actingAs(User::factory()->create(['role' => $role]))
        ->postJson('/api/sync', ['cursor' => $cursor, 'role' => $role->value, 'operations' => $operations]);
}

/** Sends one operation at a time, each from its author's device. */
function sendEach(array $operations): void
{
    foreach ($operations as $operation) {
        send([$operation], Role::from($operation['author']))->assertOk()->assertJson(['accepted' => [$operation['id']], 'refused' => []]);
    }
}

function anomalies(): array
{
    return DB::table('anomalies')->orderBy('id')->get()
        ->map(fn ($row) => [$row->type, json_decode($row->data, true)])->all();
}

function permutations(array $items): array
{
    if (count($items) < 2) {
        return [$items];
    }
    $all = [];
    foreach ($items as $index => $item) {
        $others = $items;
        unset($others[$index]);
        foreach (permutations(array_values($others)) as $rest) {
            $all[] = [$item, ...$rest];
        }
    }

    return $all;
}

const CASHIER_DEVICE = 'd0000000-0000-4000-8000-0000000000ca';
const OPERATOR_DEVICE = 'd0000000-0000-4000-8000-0000000000fe';

/** As a device sends what it has read from the screen of the other. */
function fromQr(array $operation): array
{
    return [...$operation, 'via' => 'qr'];
}

function sendBy(Role $role, string $device, array $operations): TestResponse
{
    return test()->actingAs(User::factory()->create(['role' => $role]))->postJson('/api/sync', [
        'cursor' => 0, 'types' => array_column(OperationType::cases(), 'value'),
        'seat' => ['role' => $role->value, 'device' => $device], 'role' => $role->value, 'operations' => $operations,
    ])->assertOk();
}

function receipt(string $order): array
{
    return operation('order.received', ['order_id' => $order], ['device' => OPERATOR_DEVICE]);
}
