<?php

use Illuminate\Foundation\Testing\DatabaseMigrations;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Tests\TestCase;

pest()->extend(TestCase::class)->use(RefreshDatabase::class)->in('Feature');

// Tests that change the schema or need other connections to see their data: no transaction around them.
pest()->extend(TestCase::class)->use(DatabaseMigrations::class)->in('Committed');

/**
 * Runs the task in another process, so with its own MySQL connection. Returns its process id.
 * A connection cannot be shared across a fork: both sides open a new one.
 */
function inAnotherProcess(Closure $task): int
{
    DB::disconnect();
    $pid = pcntl_fork();
    if ($pid !== 0) {
        return $pid;
    }

    try {
        $task();
    } catch (Throwable $error) {
        fwrite(STDERR, $error);
    }
    // Leaves without running the shutdown of the test suite, which belongs to the parent.
    posix_kill(posix_getpid(), SIGKILL);
    exit;
}

/** Everything the task writes to the log file, errors with their details included. */
function logFileOf(Closure $task): string
{
    $file = tempnam(sys_get_temp_dir(), 'log');
    config(['logging.default' => 'single', 'logging.channels.single.path' => $file]);
    Log::forgetChannel('single');
    $task();
    Log::forgetChannel('single');

    return tap(file_get_contents($file), fn () => unlink($file));
}
