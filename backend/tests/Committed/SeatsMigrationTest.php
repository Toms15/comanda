<?php

use App\Enums\Role;
use App\Models\Product;
use App\Models\User;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

function seatsMigration(): object
{
    return require database_path('migrations/2027_01_02_000000_create_seats.php');
}

function seated(): array
{
    return DB::table('seats')->orderBy('role')->get(['role', 'device', 'generation'])->map(fn ($row) => array_values((array) $row))->all();
}

const OLD_CASHIER = 'd0000000-0000-4000-8000-0000000000f1';
const NEW_CASHIER = 'd0000000-0000-4000-8000-0000000000f2';

test('the seats are added without touching what is stored, and whoever did the last thing has one', function () {
    $product = Product::factory()->create()->id;
    $evening = [...opening(), 'device' => OLD_CASHIER];
    $order = [...order($evening['id']), 'device' => NEW_CASHIER];
    sendEach([$evening, $order, closing($evening['id'], 1, ['device' => NEW_CASHIER]), status($order['id'], 'ready', 4), load($product, 5)]);
    $stored = fn () => array_map(fn ($table) => DB::table($table)->get()->map(fn ($row) => (array) $row)->all(), ['evenings', 'orders', 'product_states']);
    $schema = fn () => array_map(fn ($table) => DB::selectOne("show create table `$table`")->{'Create Table'}, ['evenings', 'orders', 'product_states', 'seats']);
    DB::table('seats')->delete();
    [$before, $expected] = [$stored(), $schema()];
    $withoutCount = fn (array $tables) => preg_replace('/ AUTO_INCREMENT=\d+/', '', $tables);
    $left = PHP_INT_MAX;
    DB::listen(function ($query) use (&$left) {
        if (preg_match('/^(alter|create)/', $query->sql) && --$left === 0) {
            throw new RuntimeException('Interrupted');
        }
    });

    foreach (range(1, 5) as $stop) {
        seatsMigration()->down();
        expect(Schema::hasTable('seats'))->toBeFalse()->and(Schema::hasColumn('orders', 'status_generation'))->toBeFalse();
        $left = $stop;
        expect(fn () => seatsMigration()->up())->toThrow(RuntimeException::class);
        $left = PHP_INT_MAX;
        seatsMigration()->up();
        seatsMigration()->up();
        expect($withoutCount($schema()))->toBe($withoutCount($expected));
        expect($stored())->toBe($before);
        expect(seated())->toBe([['cashier', NEW_CASHIER, 0], ['operator', 'd0000000-0000-4000-8000-000000000001', 0]]);
    }
});

test('until the migration is run everything goes on as before the seats', function () {
    $product = Product::factory()->create()->id;
    seatsMigration()->down();
    $evening = opening();
    $order = order($evening['id']);
    $seat = fn (Role $role) => ['role' => $role->value, 'device' => NEW_CASHIER, 'generation' => 0, 'holding' => true, 'queued' => 0];
    $sync = fn (Role $role, array $operations) => $this->actingAs(User::factory()->create(['role' => $role]))
        ->postJson('/api/sync', ['cursor' => 0, 'role' => $role->value, 'operations' => $operations, 'seat' => $seat($role)])
        ->assertOk()->assertJsonMissingPath('seat')->assertJson(['accepted' => array_column($operations, 'id'), 'refused' => []]);

    $sync(Role::Cashier, [$evening, $order, closing($evening['id'])]);
    $sync(Role::Operator, [status($order['id'], 'ready', 1), load($product, 3), productStatus($product, 'sold_out', 2)])->assertJsonPath('awaited', []);
    send([reopening($evening['id'])])->assertJsonCount(1, 'accepted');
    $this->actingAs(User::factory()->create(['role' => Role::Admin]))->getJson('/api/admin/price-list')->assertOk();
    $this->actingAs(User::factory()->create())
        ->postJson('/api/takeover', ['role' => 'cashier', 'device' => OLD_CASHIER, 'generation' => null, 'seen' => null])->assertConflict();
    expect(anomalies())->toBe([]);

    seatsMigration()->up();
});

test('two devices that take over at the same moment have two generations, and only the last one the seat', function () {
    $sync = fn (string $device) => $this->actingAs(User::factory()->create())->postJson('/api/sync', ['cursor' => 0, 'seat' => ['role' => 'cashier', 'device' => $device]]);
    $sync(OLD_CASHIER)->assertJsonPath('seat.active', true);
    $user = User::factory()->create();
    $devices = [NEW_CASHIER, 'd0000000-0000-4000-8000-0000000000f3', 'd0000000-0000-4000-8000-0000000000f4'];
    $pids = array_map(fn (string $device) => inAnotherProcess(fn () => $this->actingAs($user)
        ->postJson('/api/takeover', ['role' => 'cashier', 'device' => $device, 'generation' => 0, 'seen' => 0])), $devices);
    foreach ($pids as $pid) {
        pcntl_waitpid($pid, $status);
    }

    // The others were told about a device that was no longer at work.
    expect(DB::table('seats')->orderBy('generation')->pluck('generation')->all())->toBe([0, 1]);
    expect(DB::table('seats')->whereNull('replaced_at')->count())->toBe(1);
});

test('a second operator that has only received the orders does not take the place of the one at work', function () {
    $evening = opening();
    $order = order($evening['id']);
    $receipt = fn (string $device) => operation('order.received', ['order_id' => $order['id']], ['device' => $device]);
    $seatedAgain = function () {
        DB::table('seats')->delete();
        seatsMigration()->up();

        return array_column(array_filter(seated(), fn (array $seat) => $seat[0] === 'operator'), 1);
    };
    sendEach([$evening, $order, $receipt(OLD_CASHIER)]);
    // Unless there is nothing else.
    expect($seatedAgain())->toBe([OLD_CASHIER]);
    sendEach([status($order['id'], 'ready', 1, ['device' => NEW_CASHIER]), $receipt(OLD_CASHIER)]);
    expect($seatedAgain())->toBe([NEW_CASHIER]);
});
