<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Which device works as the cashier, and which one as the operator. What is stored already counts as generation 0, that of
 * before any takeover. MySQL does not undo what an interrupted attempt has left, so every step is skipped if already done.
 */
return new class extends Migration
{
    private const GENERATIONS = ['evenings' => 'state_generation', 'orders' => 'status_generation', 'product_states' => 'generation'];

    public function up(): void
    {
        // Compared before the sequence: see App\Sync\OperationIntake.
        foreach (self::GENERATIONS as $name => $column) {
            if (! Schema::hasColumn($name, $column)) {
                Schema::table($name, fn (Blueprint $table) => $table->unsignedInteger($column)->default(0));
            }
        }
        if (! Schema::hasTable('seats')) {
            Schema::create('seats', function (Blueprint $table) {
                $table->id();
                $table->string('role', 20);
                $table->uuid('device');
                // The highest one of a role is at work. The others have been replaced.
                $table->unsignedInteger('generation');
                // All in milliseconds, by the clock of the server.
                $table->unsignedBigInteger('since');
                $table->unsignedBigInteger('replaced_at')->nullable();
                // As they were when it was replaced: later contacts are in the cache.
                $table->unsignedBigInteger('seen_at')->nullable();
                $table->unsignedInteger('queued')->nullable();
                // It has sent everything, or nobody waits for it any more.
                $table->unsignedBigInteger('settled_at')->nullable();
            });
        }
        if (! Schema::hasIndex('seats', ['role', 'device'], 'unique')) {
            Schema::table('seats', fn (Blueprint $table) => $table->unique(['role', 'device']));
        }
        $this->seatWhoIsWorking();
    }

    public function down(): void
    {
        Schema::dropIfExists('seats');
        foreach (self::GENERATIONS as $name => $column) {
            if (Schema::hasColumn($name, $column)) {
                Schema::table($name, fn (Blueprint $table) => $table->dropColumn($column));
            }
        }
    }

    /** Whoever did the last thing goes on without being asked anything, even if another device gets here first. */
    private function seatWhoIsWorking(): void
    {
        foreach (['cashier', 'operator'] as $role) {
            $device = DB::table('sync_log')->where('type', 'operation')->where('data->author', $role)->orderByDesc('id')->value('data->device');
            if ($device && DB::table('seats')->where('role', $role)->doesntExist()) {
                DB::table('seats')->insert(['role' => $role, 'device' => $device, 'generation' => 0, 'since' => now()->getTimestampMs()]);
            }
        }
    }
};
