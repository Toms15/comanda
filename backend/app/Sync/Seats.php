<?php

namespace App\Sync;

use App\Enums\Role;
use Illuminate\Database\QueryException;
use Illuminate\Support\Arr;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

/**
 * Only one device at a time works as the cashier, and one as the operator: the one nobody has replaced. Each takeover
 * gives the next one, under the same lock as the log. Generation 0 is that of before any takeover, and of every operation
 * that does not say its own.
 *
 * A seat decides who can work, and never what is accepted: whatever a replaced device still has to send is stored.
 *
 * Until the migration that adds them is run there are no seats, and everything goes on as before them.
 */
final class Seats
{
    private function __construct() {}

    /**
     * What a device that syncs is told of its seat. It takes it if nobody has it, or if its generation is later than any known
     * here: the server has gone back to a backup, and the device has not. `holding`: it believes the seat is its own.
     *
     * @return array<string, mixed>|null Null when there is nothing to say.
     */
    public static function enter(Role $role, string $device, ?int $generation, bool $holding): ?array
    {
        $rows = self::rows();
        if ($rows === null) {
            return null;
        }
        $active = self::activeIn($rows, $role);
        if (! $active || ($holding && $generation > $active->generation)) {
            SyncLog::write(function () use ($role, $device, $generation, $holding) {
                $active = self::activeIn(self::rows(), $role);
                if ($holding && $generation !== null) {
                    if (! $active || $generation > $active->generation) {
                        self::seat($role, $device, $generation);
                    }
                } elseif (! $active && $generation === null) {
                    // Somebody had it, in a log that outlived the seats.
                    $highest = self::highestInLog($role);
                    self::seat($role, $device, $highest > 0 ? $highest + 1 : 0);
                }
            });
            $rows = self::rows();
        }

        return self::describe($rows, $role, $device);
    }

    /** An app made before the seats does not say which device it is, but its operations do: who works without a rival has the seat. */
    public static function adopt(Role $role, string $device): void
    {
        $rows = self::rows();
        if ($rows !== null && ! self::activeIn($rows, $role)) {
            self::enter($role, $device, null, false);
        }
    }

    /**
     * Takes the place of the device of generation `seen`, which is the one the user was told about, or of nobody if null. Sent
     * again after a lost answer it changes nothing. `known` is the highest generation the device has ever heard of.
     *
     * @return array{bool, array<string, mixed>|null} Whether the seat is now its own, and what there is to say of it.
     */
    public static function take(Role $role, string $device, ?int $known, ?int $seen): array
    {
        return SyncLog::write(function () use ($role, $device, $known, $seen) {
            $rows = self::rows();
            if ($rows === null) {
                return [false, null];
            }
            $active = self::activeIn($rows, $role);
            $mine = $active?->device === $device;
            if ($mine && $active->generation > ($known ?? -1)) {
                return [true, self::describe($rows, $role, $device)];
            }
            if (! $mine && $active?->generation !== $seen) {
                return [false, self::describe($rows, $role, $device)];
            }
            self::seat($role, $device, max($active->generation ?? -1, $known ?? -1, self::highestInLog($role)) + 1);
            Presence::record($role);

            return [true, self::describe(self::rows(), $role, $device)];
        });
    }

    /**
     * Whether what this device sends has to be pointed out. `identified`: it says itself who it is. Otherwise it is an app made before the
     * seats, known from its operations: then only if it did have the seat.
     */
    public static function isOutOfSeat(Role $role, string $device, bool $identified): bool
    {
        $rows = self::rows();
        $active = $rows === null ? null : self::activeIn($rows, $role);

        return $active !== null && $active->device !== $device && ($identified || self::rowOf($rows, $role, $device)?->since !== null);
    }

    /** Null if nobody has the seat, or if there are no seats yet. */
    public static function deviceAtWork(Role $role): ?string
    {
        return self::activeIn(self::rows() ?? collect(), $role)?->device;
    }

    /** That of the seat of this device, or 0 if it does not have it. */
    public static function generationOf(Role $role, string $device): int
    {
        $active = self::activeIn(self::rows() ?? collect(), $role);

        return $active?->device === $device ? $active->generation : 0;
    }

    /** A device that is not at work has something left: whoever counts has to know, also if it has never had the seat. */
    public static function await(Role $role, string $device, int $queued, int $refused): void
    {
        $rows = self::rows();
        if ($rows === null || self::rowOf($rows, $role, $device)) {
            return;
        }
        $now = now()->getTimestampMs();
        DB::table('seats')->insertOrIgnore([
            'role' => $role->value, 'device' => $device, 'generation' => 0, 'replaced_at' => $now, 'seen_at' => $now, 'queued' => $queued, 'refused' => $refused,
        ]);
    }

    /** A device that knows it is not at work does nothing more: once it has nothing left, not even refused, nothing is missing. */
    public static function settle(Role $role, string $device): void
    {
        $row = ($rows = self::rows()) === null ? null : self::rowOf($rows, $role, $device);
        if ($row && $row->replaced_at !== null && $row->settled_at === null) {
            self::dismiss($row->id);
        }
    }

    /** Nobody waits for it any more. What it sends is accepted all the same. */
    public static function dismiss(int $id): void
    {
        DB::table('seats')->where('id', $id)->whereNotNull('replaced_at')->update(['settled_at' => now()->getTimestampMs()]);
    }

    /**
     * The devices not at work that may still have something to send. The times are elapsed milliseconds; `replaced_ago` is null for
     * one that has never had the seat.
     *
     * @return list<array{id: int, role: string, replaced_ago: ?int, seen_ago: ?int, queued: ?int, refused: ?int}>
     */
    public static function awaited(): array
    {
        return (self::rows() ?? collect())->whereNotNull('replaced_at')->whereNull('settled_at')->sortBy('replaced_at')
            ->map(fn (object $row) => [
                'id' => $row->id, 'role' => $row->role, 'replaced_ago' => $row->since === null ? null : self::ago($row->replaced_at), ...self::contactOf($row),
            ])->values()->all();
    }

    private static function seat(Role $role, string $device, int $generation): void
    {
        $now = now()->getTimestampMs();
        foreach (self::rows()->where('role', $role->value)->where('device', '!=', $device)->whereNull('replaced_at') as $row) {
            ['seen_ago' => $ago, 'queued' => $queued, 'refused' => $refused] = self::contactOf($row);
            DB::table('seats')->where('id', $row->id)->update(['replaced_at' => $now, 'seen_at' => $ago === null ? null : $now - $ago, 'queued' => $queued, 'refused' => $refused]);
        }
        DB::table('seats')->updateOrInsert(['role' => $role->value, 'device' => $device], [
            'generation' => $generation, 'since' => $now, 'replaced_at' => null, 'seen_at' => null, 'queued' => null, 'refused' => null, 'settled_at' => null,
        ]);
    }

    /**
     * @param  Collection<int, object>  $rows
     * @return array<string, mixed>|null
     */
    private static function describe(Collection $rows, Role $role, string $device): ?array
    {
        $active = self::activeIn($rows, $role);
        if (! $active) {
            return null;
        }
        $seat = ['role' => $role->value, 'active' => $active->device === $device, 'generation' => $active->generation];

        return $seat['active'] ? $seat : [...$seat, 'since_ago' => self::ago($active->since), ...Arr::except(self::contactOf($active), 'refused')];
    }

    /**
     * When it was last heard of, and how many operations it had then, to send or refused: null if nobody knows.
     *
     * @return array{seen_ago: ?int, queued: ?int, refused: ?int}
     */
    private static function contactOf(object $row): array
    {
        ['ago' => $ago, 'queued' => $queued, 'refused' => $refused] = Presence::ofDevice(Role::from($row->role), $row->device);
        if ($ago === null && $row->seen_at !== null) {
            [$ago, $queued, $refused] = [self::ago($row->seen_at), $row->queued, $row->refused];
        }
        // An app made before the seats is only heard of by its role.
        $ofRole = $row->replaced_at === null ? Presence::ago(Role::from($row->role)) : null;
        if ($ofRole !== null && ($ago === null || $ofRole < $ago - 1000)) {
            [$ago, $queued, $refused] = [$ofRole, null, null];
        }

        return ['seen_ago' => $ago, 'queued' => $queued, 'refused' => $refused];
    }

    private static function ago(int $time): int
    {
        return max(0, now()->getTimestampMs() - $time);
    }

    /** @param Collection<int, object> $rows */
    private static function activeIn(Collection $rows, Role $role): ?object
    {
        return $rows->whereNull('replaced_at')->firstWhere('role', $role->value);
    }

    /** @param Collection<int, object> $rows */
    private static function rowOf(Collection $rows, Role $role, string $device): ?object
    {
        return $rows->where('role', $role->value)->firstWhere('device', $device);
    }

    private static function highestInLog(Role $role): int
    {
        return (int) DB::table('sync_log')->where('type', 'operation')->where('data->author', $role->value)
            ->selectRaw("max(cast(data->>'$.generation' as unsigned)) as highest")->value('highest');
    }

    /**
     * The latest generation first. Null without the table: that error, unlike others, leaves the transaction as it was, so it can
     * be caught also while operations are being saved.
     *
     * @return Collection<int, object>|null
     */
    private static function rows(): ?Collection
    {
        try {
            return DB::table('seats')->orderByDesc('generation')->orderByDesc('id')->get();
        } catch (QueryException $error) {
            if ($error->getCode() !== '42S02') {
                throw $error;
            }

            return null;
        }
    }
}
