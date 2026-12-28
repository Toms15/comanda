<?php

namespace App\Http\Controllers;

use App\Sync\OperationIntake;
use App\Sync\SyncLog;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * Each device calls it every 3 seconds: with nothing new it must cost no more than one read by primary key.
 * A 409 tells the device that its cursor means nothing here: it has to start again from zero.
 */
class SyncController extends Controller
{
    public function __invoke(Request $request): JsonResponse
    {
        ['cursor' => $cursor, 'operations' => $operations] = $request->validate([
            'cursor' => ['required', 'integer:strict', 'min:0'],
            // Whose operations they are, according to the device.
            'role' => ['required_with:operations', 'string'],
            'operations' => ['sometimes', 'list', 'max:100'],
        ]) + ['operations' => []];
        $role = $request->user()->role;
        // Another tab has changed user: refusing the operations one by one would take them out of the queue.
        abort_if($request->has('role') && $request->input('role') !== $role->value, 403);

        $page = SyncLog::after($cursor);
        abort_if($page === null, 409);

        $outcome = ['accepted' => [], 'refused' => []];
        if ($operations) {
            $outcome = OperationIntake::receive($operations, $role);
            $page = SyncLog::after($cursor);
        }

        return response()->json([...$page, ...$outcome]);
    }
}
