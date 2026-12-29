<?php

use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

function schemaOf(string ...$tables): array
{
    return array_map(fn ($table) => DB::selectOne("show create table `$table`")->{'Create Table'}, $tables);
}

test('the migration can run again after stopping at any step, and keeps what is already stored', function () {
    $migration = require database_path('migrations/2026_12_28_200000_create_orders.php');
    $tables = ['sync_log', 'evenings', 'orders', 'order_lines', 'anomalies'];
    // Only what this migration makes, without the later ones.
    $migration->down();
    $migration->up();
    $expected = schemaOf(...$tables);

    $left = PHP_INT_MAX;
    DB::listen(function ($query) use (&$left) {
        if (preg_match('/^(create|alter)/', $query->sql) && --$left === 0) {
            throw new RuntimeException('Interrupted');
        }
    });

    $stops = 0;
    do {
        $migration->down();
        $left = ++$stops;
        try {
            $migration->up();
            $interrupted = false;
        } catch (RuntimeException) {
            $interrupted = true;
        }
        $left = PHP_INT_MAX;
        $stored = Schema::hasTable('evenings');
        if ($stored) {
            DB::table('evenings')->insert(['id' => 'e0000000-0000-4000-8000-000000000001']);
        }

        $migration->up();

        expect(schemaOf(...$tables))->toBe($expected);
        expect(DB::table('evenings')->count())->toBe($stored ? 1 : 0);
    } while ($interrupted && $stops < 20);
    expect($stops)->toBeGreaterThan(6)->toBeLessThan(20);
});

test('the note is added to the orders already stored, and running it again changes nothing', function () {
    $migration = require database_path('migrations/2026_12_29_000000_add_note_to_orders.php');
    $expected = schemaOf('orders');
    $migration->down();
    $stored = ['id' => 'a0000000-0000-4000-8000-000000000001', 'number' => 41, 'customer' => 'Mario'];
    DB::table('orders')->insert($stored);

    $migration->up();
    $migration->up();

    expect(schemaOf('orders'))->toBe($expected);
    expect((array) DB::table('orders')->first())->toMatchArray([...$stored, 'note' => null]);
});

test('the status is added to the orders already stored, which are new, even after stopping at any step', function () {
    $migration = require database_path('migrations/2026_12_29_200000_add_status_to_orders.php');
    $expected = schemaOf('orders');
    $stored = ['id' => 'a0000000-0000-4000-8000-000000000001', 'number' => 41, 'customer' => 'Mario'];
    DB::table('orders')->insert($stored);

    $left = PHP_INT_MAX;
    DB::listen(function ($query) use (&$left) {
        if (str_starts_with($query->sql, 'alter') && --$left === 0) {
            throw new RuntimeException('Interrupted');
        }
    });
    foreach ([1, 2, 3, 4] as $stop) {
        $migration->down();
        expect(Schema::hasColumn('orders', 'status'))->toBeFalse();
        $left = $stop;
        expect(fn () => $migration->up())->toThrow(RuntimeException::class);
        $left = PHP_INT_MAX;

        $migration->up();
        $migration->up();

        expect(schemaOf('orders'))->toBe($expected);
        expect((array) DB::table('orders')->first())->toMatchArray([...$stored, 'status' => 'new', 'status_sequence' => 0, 'status_at' => null]);
    }
});
