<?php

namespace App\Sync;

use Illuminate\Support\Facades\Cache;

/**
 * When a device of the operator last received an answer to a sync, so that the cashier knows whether somebody is there.
 *
 * It is written every 3 seconds, so not in the log, where entries stay for good and writers wait for each other. In the
 * cache it is one row on its own: emptying it only means that nobody has been seen until the operator's next sync.
 */
final class OperatorPresence
{
    private const KEY = 'operator-seen-at';

    /** A problem of the cache is reported, and never stops a sync: orders matter more. */
    public static function record(): void
    {
        rescue(fn () => Cache::forever(self::KEY, now()->getTimestampMs()));
    }

    /**
     * Milliseconds since then, or null if nobody has been seen. An elapsed time, and not a time: the clock of the device that
     * asks may be wrong.
     */
    public static function ago(): ?int
    {
        $seenAt = rescue(fn () => Cache::get(self::KEY));

        return is_numeric($seenAt) ? max(0, now()->getTimestampMs() - (int) $seenAt) : null;
    }
}
