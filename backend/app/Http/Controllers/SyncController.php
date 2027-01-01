<?php

namespace App\Http\Controllers;

use App\Enums\OperationType;
use App\Enums\Role;
use App\Sync\OperationIntake;
use App\Sync\Presence;
use App\Sync\SyncLog;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * Each device calls it every 3 seconds: with nothing new it must cost no more than one read by primary key, and
 * one read and one write in the cache for the presence of the two roles.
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

        $page = SyncLog::after($cursor, $types);
        abort_if($page === null, 409);

        $outcome = ['accepted' => [], 'refused' => []];
        if ($operations) {
            $outcome = OperationIntake::receive($operations, $role);
            $page = SyncLog::after($cursor, $types);
        }

        Presence::record($role);
        $other = $role === Role::Cashier ? Role::Operator : Role::Cashier;

        return response()->json([
            ...$page,
            ...$outcome,
            // What this server understands: an operation an older one has refused can then be sent again.
            'types' => array_column(OperationType::cases(), 'value'),
            "{$other->value}_seen_ago" => Presence::ago($other),
        ]);
    }
}
