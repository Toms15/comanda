<?php

namespace App\Http\Controllers;

use App\Enums\OperationType;
use App\Enums\Role;
use App\Sync\Operation;
use App\Sync\OperationIntake;
use App\Sync\Presence;
use App\Sync\Seats;
use App\Sync\SyncLog;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Validator;
use Illuminate\Validation\Rule;

/**
 * Each device calls it every 3 seconds: with nothing new it must cost no more than two reads of the log by primary key, two or three of the
 * few rows of the seats, and a few reads and writes in the cache for the presence.
 * A 409 tells the device that its cursor means nothing here: it has to start again from zero.
 */
class SyncController extends Controller
{
    public function __invoke(Request $request): JsonResponse
    {
        ['cursor' => $cursor, 'operations' => $operations, 'types' => $types] = $request->validate([
            'cursor' => ['required', 'integer:strict', 'min:0'],
            // Whose operations they are, according to the device.
            'role' => ['required_with:operations', 'string'],
            'operations' => ['sometimes', 'list', 'max:100'],
            // Of the operations this version of the app understands.
            'types' => ['sometimes', 'list'],
            'types.*' => ['string'],
        ]) + ['operations' => [], 'types' => OperationType::FIRST];
        $role = $request->user()->role;
        // Another tab has changed user: refusing the operations one by one would take them out of the queue.
        abort_if($request->has('role') && $request->input('role') !== $role->value, 403);

        // Before the page: who has just taken over goes on only when it has received everything there was at that moment.
        ['device' => $device, 'generation' => $generation, 'holding' => $holding, 'queued' => $queued, 'refused' => $refused] = $this->readSeat($request, $role);
        // A problem here must never stop an order.
        $seat = $device === null ? null : rescue(fn () => Seats::enter($role, $device, $generation, $holding === true));

        $page = SyncLog::after($cursor, $types);
        abort_if($page === null, 409);

        $outcome = ['accepted' => [], 'refused' => []];
        if ($operations) {
            $outcome = OperationIntake::receive($operations, $role, $device);
            $page = SyncLog::after($cursor, $types);
        }
        $left = $queued === null ? null : max(0, $queued - count($outcome['accepted']) - count($outcome['refused']));
        $refused = $queued === null ? null : ($refused ?? 0) + count($outcome['refused']);
        rescue(fn () => $this->follow($role, $device, $seat, $holding, $left, $refused, $operations, $cursor));
        $other = $role === Role::Cashier ? Role::Operator : Role::Cashier;

        return response()->json([
            ...$page,
            ...$outcome,
            // What this server understands: an operation an older one has refused can then be sent again.
            'types' => [...array_column(OperationType::cases(), 'value'), ...OperationIntake::FROM_QR],
            "{$other->value}_seen_ago" => Presence::ago($other),
            "{$other->value}_cursor" => Presence::savedUpTo($other),
            ...($seat ? ['seat' => $seat] : []),
            // For who counts the stock.
            ...($role === Role::Operator ? ['awaited' => rescue(fn () => Seats::awaited(), [])] : []),
        ]);
    }

    /**
     * What the device says of itself. Never a reason to refuse the request: with something wrong, or of another role because
     * another tab has changed user, it is as if it had said nothing. So do the apps made before the seats.
     *
     * @return array{device: ?string, generation: ?int, holding: ?bool, queued: ?int, refused: ?int}
     */
    private function readSeat(Request $request, Role $role): array
    {
        $validator = Validator::make((array) $request->input('seat'), [
            'role' => ['required', 'string', Rule::in([$role->value])],
            'device' => ['bail', 'required', 'string', Operation::UUID],
            'generation' => ['sometimes', 'required', 'integer:strict', 'min:0', 'max:1000000'],
            // Left out until the server has told it something.
            'holding' => ['sometimes', 'required', 'boolean:strict'],
            // Left out when it does not know: it may have to send again what the server has lost.
            'queued' => ['sometimes', 'required', 'integer:strict', 'min:0'],
            'refused' => ['sometimes', 'required', 'integer:strict', 'min:0'],
        ]);

        return ($validator->fails() ? [] : $validator->validated()) + ['device' => null, 'generation' => null, 'holding' => null, 'queued' => null, 'refused' => null];
    }

    /**
     * @param  array<string, mixed>|null  $seat
     * @param  list<mixed>  $operations
     */
    private function follow(Role $role, ?string $device, ?array $seat, ?bool $holding, ?int $left, ?int $refused, array $operations, int $cursor): void
    {
        if ($device === null) {
            $last = Operation::read(end($operations) ?: null);
            if ($last?->author === $role) {
                Seats::adopt($role, $last->device);
            }
            if ($last === null || ! Seats::isOutOfSeat($role, $last->device, identified: false)) {
                Presence::record($role);
            }

            return;
        }
        // Who is receiving everything again says nothing of its queue: what it asks after is not saved until it has it all.
        Presence::recordDevice($role, $device, $left, $refused, $left === null ? null : $cursor);
        if ($seat === null || $seat['active']) {
            Presence::record($role);
        } elseif ($left + $refused > 0) {
            Seats::await($role, $device, $left, $refused);
        } elseif ($holding === false && $left === 0) {
            Seats::settle($role, $device);
        }
    }
}
