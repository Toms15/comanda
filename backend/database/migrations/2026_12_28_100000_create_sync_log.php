<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // MySQL does not undo created tables: what an interrupted attempt has left is rebuilt from scratch.
        $this->down();

        // Its only row is the lock taken by every write to the log: see App\Sync\SyncLog.
        Schema::create('sync_state', function (Blueprint $table) {
            $table->unsignedTinyInteger('id')->primary();
        });

        // The id is the position in the log, that is the cursor of the devices.
        Schema::create('sync_log', function (Blueprint $table) {
            $table->id();
            $table->string('type', 40);
            $table->json('data');
            $table->timestamp('created_at')->useCurrent();
        });

        DB::table('sync_state')->insert(['id' => 1]);
        $this->addExistingPriceList();
    }

    public function down(): void
    {
        Schema::dropIfExists('sync_log');
        Schema::dropIfExists('sync_state');
    }

    /** Devices only know what is in the log. Written out here, so that later changes to the models do not alter it. */
    private function addExistingPriceList(): void
    {
        $add = fn (string $type, array $data) => DB::table('sync_log')->insert([
            'type' => $type,
            'data' => json_encode($data, JSON_THROW_ON_ERROR),
        ]);

        foreach (DB::table('categories')->orderBy('id')->get() as $category) {
            $add('category', [
                'id' => $category->id,
                'name' => $category->name,
                'position' => $category->position,
                'active' => (bool) $category->active,
            ]);
        }

        foreach (DB::table('products')->orderBy('id')->get() as $product) {
            $add('product', [
                'id' => $product->id,
                'category_id' => $product->category_id,
                'name' => $product->name,
                'price_cents' => $product->price_cents,
                'position' => $product->position,
                'active' => (bool) $product->active,
            ]);
        }
    }
};
