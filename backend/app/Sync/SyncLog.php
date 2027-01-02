<?php

namespace App\Sync;

use Closure;
use Illuminate\Support\Facades\DB;

/**
 * Everything the devices have to know, in order. The position of an entry is the cursor.
 *
 * MySQL assigns positions when a row is inserted, not when it is committed: with two writers at once a device could
 * read position 8, move its cursor there and never see 7, committed later. So every writer first takes the same row
 * lock and holds it until the commit: whoever sees a position also sees all the previous ones.
 */
final class SyncLog
{
    private const PAGE_SIZE = 200;

    private function __construct() {}

    /**
     * The only way to add entries, in the same transaction as the change they describe.
     *
     * The lock comes first also because the transaction then reads what the previous writer has left.
     *
     * @template T
     *
     * @param  Closure(self): T  $write
     * @return T
     */
    public static function write(Closure $write): mixed
    {
        return DB::transaction(function () use ($write) {
            DB::table('sync_state')->where('id', 1)->lockForUpdate()->soleValue('id');

            return $write(new self);
        });
    }

    /**
     * @param  array<string, mixed>  $data
     */
    public function append(string $type, array $data): void
    {
        $this->insert($type, $data);
    }

    public function appendOperation(Operation $operation): void
    {
        $this->insert('operation', $operation->toArray(), $operation->id);
    }

    public function findOperation(string $id): ?Operation
    {
        $data = DB::table('sync_log')->where('operation_id', $id)->value('data');

        return $data === null ? null : Operation::fromLog(json_decode($data, true, flags: JSON_THROW_ON_ERROR));
    }

    /**
     * @param  array<string, mixed>  $data
     */
    private function insert(string $type, array $data, ?string $operationId = null): void
    {
        DB::table('sync_log')->insert([
            'type' => $type,
            'data' => json_encode($data, JSON_THROW_ON_ERROR),
            'operation_id' => $operationId,
        ]);
    }

    public static function has(int $cursor): bool
    {
        return DB::table('sync_log')->where('id', $cursor)->exists();
    }

    /**
     * Null when the log does not hold the entry at the cursor. Entries are never deleted, so the device received it from
     * a log that is no longer this one, for example before a backup was restored.
     *
     * Operations of a type the app does not know are left out: it would refuse the whole page, and with it every order. Once
     * updated it receives everything again: see `openDatabase` in frontend/src/local-store.ts.
     *
     * @param  list<string>  $types
     * @return array{entries: list<array{type: string, data: mixed}>, cursor: int, more: bool}|null
     */
    public static function after(int $cursor, array $types): ?array
    {
        $rows = DB::table('sync_log')->where('id', '>=', $cursor)->orderBy('id')
            ->limit(self::PAGE_SIZE + 2)->get(['id', 'type', 'data']);
        if ($cursor > 0 && $rows->shift()?->id !== $cursor) {
            return null;
        }
        $page = $rows->take(self::PAGE_SIZE);

        $more = $rows->count() > self::PAGE_SIZE;
        $entries = $page->map(fn (object $row) => ['type' => $row->type, 'data' => json_decode($row->data, flags: JSON_THROW_ON_ERROR)])
            ->filter(fn (array $entry) => $entry['type'] !== 'operation' || in_array($entry['data']->type, $types, true))
            ->values()->all();

        return [
            'entries' => $entries,
            // An app accepts a new cursor only with some news, or with another page to come.
            'cursor' => $entries || $more ? $page->last()->id : $cursor,
            'more' => $more,
        ];
    }
}
