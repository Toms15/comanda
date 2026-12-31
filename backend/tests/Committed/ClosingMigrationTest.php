<?php

use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

const CLOSING_COLUMNS = ['closed', 'state_sequence', 'state_at', 'state_operation_id'];

function closingMigration(): object
{
    return require database_path('migrations/2026_12_31_000000_add_closing_to_evenings.php');
}

test('closings are added without touching what is stored, also after stopping at any step', function () {
    $evening = opening(41);
    sendEach([$evening, order($evening['id'])]);
    $schema = fn () => DB::selectOne('show create table `evenings`')->{'Create Table'};
    $stored = fn () => DB::table('evenings')->get(['id', 'first_number', 'opened_at'])->map(fn ($row) => (array) $row)->all();
    [$before, $expected] = [$stored(), $schema()];
    $left = PHP_INT_MAX;
    DB::listen(function ($query) use (&$left) {
        if (str_starts_with($query->sql, 'alter') && --$left === 0) {
            throw new RuntimeException('Interrupted');
        }
    });
    foreach (range(1, count(CLOSING_COLUMNS)) as $stop) {
        closingMigration()->down();
        expect(Schema::hasColumn('evenings', 'closed'))->toBeFalse();
        $left = $stop;
        expect(fn () => closingMigration()->up())->toThrow(RuntimeException::class);
        $left = PHP_INT_MAX;
        closingMigration()->up();
        closingMigration()->up();
        expect($schema())->toBe($expected);
        expect($stored())->toBe($before);
    }
    expect((array) DB::table('evenings')->first(CLOSING_COLUMNS))->toBe(['closed' => 0, 'state_sequence' => 0, 'state_at' => null, 'state_operation_id' => null]);
});

test('until the migration is run evenings and orders are still accepted, and closings wait in the queue', function () {
    closingMigration()->down();
    $evening = opening();
    [$order, $closing] = [order($evening['id']), closing($evening['id'])];
    send([$evening, $order, $closing])->assertOk()->assertJson(['accepted' => [$evening['id'], $order['id']], 'refused' => []]);

    closingMigration()->up();
    send([$closing])->assertOk()->assertJson(['accepted' => [$closing['id']]]);
    expect((bool) DB::table('evenings')->value('closed'))->toBeTrue();
    expect(anomalies())->toBe([]);
});
