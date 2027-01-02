<?php

namespace App\Http\Controllers;

use App\Sync\Operation;
use App\Sync\Seats;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * A device takes the place of the one at work, after its user has been told what may be missing. Only the server can do it: two
 * devices that take over together get here one after the other.
 * A 409 means that the one the user was told about is no longer at work: they have to be asked again, about the other one.
 */
class TakeoverController extends Controller
{
    public function __invoke(Request $request): JsonResponse
    {
        ['role' => $asked, 'device' => $device, 'generation' => $known, 'seen' => $seen] = $request->validate([
            'role' => ['required', 'string'],
            'device' => ['bail', 'required', 'string', Operation::UUID],
            // The highest one the device has heard of, and that of the device its user was told about.
            'generation' => ['present', 'nullable', 'integer:strict', 'min:0', 'max:1000000'],
            'seen' => ['present', 'nullable', 'integer:strict', 'min:0', 'max:1000000'],
        ]);
        $role = $request->user()->role;
        // Another tab has changed user.
        abort_if($asked !== $role->value, 403);

        [$taken, $seat] = Seats::take($role, $device, $known, $seen);

        return response()->json(['seat' => $seat], $taken ? 200 : 409);
    }
}
