<?php

namespace App\Sync;

use App\Enums\Role;
use Illuminate\Support\Facades\Cache;

/**
 * When a device of the cashier, or of the operator, last received an answer to a sync. The cashier wants to know whether the
 * operator is there, and whoever counts the stock whether something may still have to arrive.
 *
 * It is written every 3 seconds, so not in the log, where entries stay for good and writers wait for each other. In the
 * cache each role has one row of its own: emptying it only means that nobody has been seen until their next sync.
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

    private static function key(Role $role): string
    {
        return "{$role->value}-seen-at";
    }
}
