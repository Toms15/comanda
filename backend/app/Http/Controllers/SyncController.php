<?php

namespace App\Http\Controllers;

use App\Sync\SyncLog;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * Each device calls it every 3 seconds: with nothing new it must cost no more than one read by primary key.
 */
class SyncController extends Controller
{
    public function __invoke(Request $request): JsonResponse
    {
        $cursor = $request->validate(['cursor' => ['required', 'integer:strict', 'min:0']])['cursor'];

        return response()->json(SyncLog::after($cursor));
    }
}
