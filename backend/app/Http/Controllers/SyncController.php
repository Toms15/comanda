<?php

namespace App\Http\Controllers;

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
        $cursor = $request->validate(['cursor' => ['required', 'integer:strict', 'min:0']])['cursor'];

        $page = SyncLog::after($cursor);
        abort_if($page === null, 409);

        return response()->json($page);
    }
}
