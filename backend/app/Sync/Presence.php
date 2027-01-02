<?php

namespace App\Sync;

use App\Enums\Role;
use Illuminate\Support\Facades\Cache;

/**
 * When the device at work as the cashier, or as the operator, last received an answer to a sync. One that has been replaced does
 * not count: nobody is looking at it. The cashier wants to know whether the
 * operator is there, and whoever counts the stock whether something may still have to arrive.
 *
 * It is written every 3 seconds, so not in the log, where entries stay for good and writers wait for each other. In the
 * cache each role has one row of its own, and so has each device: emptying it only means that nobody has been seen until their next sync.
 */
final class Presence
{
    /** A problem of the cache is reported, and never stops a sync: orders matter more. */
    public static function record(Role $role): void
    {
        rescue(fn () => Cache::forever(self::key($role), now()->getTimestampMs()));
    }

    /**
     * Milliseconds since then, or null if nobody has been seen. An elapsed time, and not a time: the clock of the device that
     * asks may be wrong.
     */
    public static function ago(Role $role): ?int
    {
        $seenAt = rescue(fn () => Cache::get(self::key($role)));

        return is_numeric($seenAt) ? max(0, now()->getTimestampMs() - (int) $seenAt) : null;
    }

    /**
     * Up to which entry of the log the device at work has saved everything, or null if nobody knows. Not what it has been sent: the
     * answer may have been lost. A backup restored in the meantime may not have that entry: then it is of another log, and says nothing.
     */
    public static function savedUpTo(Role $role): ?int
    {
        return rescue(function () use ($role) {
            $device = Seats::deviceAtWork($role);
            $cursor = $device === null ? null : Cache::get(self::key($role, $device))['cursor'] ?? null;

            return $cursor !== null && SyncLog::has($cursor) ? $cursor : null;
        });
    }

    /**
     * `queued`: how many operations it still has to send after this answer, and `refused` those the server has refused. `cursor`: up to
     * where it has saved the log. Null if it is not known.
     */
    public static function recordDevice(Role $role, string $device, ?int $queued, ?int $refused, ?int $cursor): void
    {
        rescue(fn () => Cache::forever(self::key($role, $device), ['at' => now()->getTimestampMs(), 'queued' => $queued, 'refused' => $refused, 'cursor' => $cursor]));
    }

    /**
     * Of one device, whether or not it is the one at work.
     *
     * @return array{ago: ?int, queued: ?int, refused: ?int}
     */
    public static function ofDevice(Role $role, string $device): array
    {
        $seen = rescue(fn () => Cache::get(self::key($role, $device)));

        return is_array($seen)
            ? ['ago' => max(0, now()->getTimestampMs() - $seen['at']), 'queued' => $seen['queued'], 'refused' => $seen['refused'] ?? null]
            : ['ago' => null, 'queued' => null, 'refused' => null];
    }

    private static function key(Role $role, ?string $device = null): string
    {
        return $device === null ? "{$role->value}-seen-at" : "{$role->value}-seen-$device";
    }
}
