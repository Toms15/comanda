<?php

namespace App\Sync;

use App\Enums\OrderStatus;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/**
 * The stock of a product is the sum of its movements, which are only ever added. The devices work it out in
 * frontend/src/stock.ts: both are tested on shared/stock-cases.json.
 *
 * Every sale counts, also of an unlimited product: so the result does not depend on when the admin gave it a quantity.
 * Write only inside SyncLog::write(), whose lock makes the sums reliable.
 */
final class Stock
{
    private function __construct() {}

    /** The movements of the admin always add up to the initial quantity, or to zero when the product is unlimited. */
    public static function changeInitial(int $productId, ?int $from, ?int $to): void
    {
        $difference = ($to ?? 0) - ($from ?? 0);
        if ($difference !== 0) {
            DB::table('stock_movements')->insert([
                'id' => (string) Str::uuid(),
                'product_id' => $productId,
                'type' => 'initial',
                'quantity' => $difference,
            ]);
        }
    }

    /**
     * The movements of an order. Those of its cancellation come only when the pieces go back, and are taken away again when the
     * cashier closes the matter of a delivery nobody knew of: whether it is still delivered makes no difference, so the result
     * depends only on what has been said and not on when.
     *
     * One movement for each product, however many lines it is on. The ids come from the order, so each can only count once: this
     * can be called again whenever something else of the order arrives.
     *
     * @param  list<array{product_id: int, quantity: int}>  $lines
     */
    public static function moveOrder(string $orderId, array $lines, bool $returned = false, bool $compensated = false): void
    {
        $sold = [];
        foreach ($lines as ['product_id' => $productId, 'quantity' => $quantity]) {
            $sold[$productId] = ($sold[$productId] ?? 0) + $quantity;
        }
        $signs = ['sale' => -1, ...($returned ? ['return' => 1] : []), ...($returned && $compensated ? ['compensation' => -1] : [])];
        foreach ($signs as $type => $sign) {
            DB::table('stock_movements')->insertOrIgnore(array_map(fn (int $productId, int $quantity) => [
                'id' => NameUuid::of($orderId, "$type:$productId"),
                'product_id' => $productId,
                'type' => $type,
                'quantity' => $sign * $quantity,
                'order_id' => $orderId,
            ], array_keys($sold), $sold));
        }
    }

    /** A load, its correction or a count, with the id of the operation: so it can only count once. */
    public static function move(Operation $operation): void
    {
        DB::table('stock_movements')->insertOrIgnore([
            'id' => $operation->id,
            'product_id' => $operation->data['product_id'],
            'type' => $operation->data['kind'] ?? 'adjustment',
            'quantity' => $operation->data['quantity'],
        ]);
    }

    /**
     * @param  list<int>|null  $productIds  All of them when null.
     * @return array<int, int> By product id. Those without movements are missing.
     */
    public static function quantities(?array $productIds = null): array
    {
        return DB::table('stock_movements')
            ->when($productIds !== null, fn ($query) => $query->whereIn('product_id', $productIds))
            ->groupBy('product_id')->selectRaw('product_id, sum(quantity) as quantity')
            ->pluck('quantity', 'product_id')->map(fn ($quantity) => (int) $quantity)->all();
    }

    /**
     * How many have been sold, less those that went back to stock with a cancelled order: loads, corrections and counts do not
     * count. So the stock is always the initial quantity, less these, plus those loaded and those of the counts.
     *
     * @return array<int, int> By product id. Those never sold are missing.
     */
    public static function sold(): array
    {
        return array_map(fn (int $quantity) => -$quantity, self::sumOf(['sale', 'return', 'compensation']));
    }

    /**
     * How many the operator has loaded, less those corrected.
     *
     * @return array<int, int> By product id. Those never loaded are missing.
     */
    public static function loaded(): array
    {
        return self::sumOf(['load', 'correction']);
    }

    /**
     * What the counts have added, or taken away.
     *
     * @return array<int, int> By product id. Those never counted, or as many as expected, are missing.
     */
    public static function adjusted(): array
    {
        return self::sumOf(['adjustment']);
    }

    /**
     * The sequence of the last count of each product: the next one takes the following.
     *
     * @return array<int, int> By product id. Those without any are missing.
     */
    public static function lastAdjustments(): array
    {
        return DB::table('stock_movements')->join('sync_log', 'sync_log.operation_id', '=', 'stock_movements.id')
            ->where('stock_movements.type', 'adjustment')
            ->groupBy('product_id')->selectRaw("product_id, max(cast(sync_log.data->>'$.data.sequence' as unsigned)) as sequence")
            ->pluck('sequence', 'product_id')->map(fn ($sequence) => (int) $sequence)->all();
    }

    /**
     * The pieces of the orders still open: sold, and maybe still there. Open as in `isOpen` of App\Sync\OperationIntake.
     *
     * @return array<int, int> By product id.
     */
    public static function undelivered(): array
    {
        return DB::table('order_lines')->join('orders', 'orders.id', '=', 'order_lines.order_id')
            ->where('orders.status', '!=', OrderStatus::Delivered->value)->whereNull('orders.cancelled_at')
            ->groupBy('product_id')->selectRaw('product_id, sum(quantity) as quantity')
            ->pluck('quantity', 'product_id')->map(fn ($quantity) => (int) $quantity)->all();
    }

    /**
     * @param  list<string>  $types
     * @return array<int, int> By product id.
     */
    private static function sumOf(array $types): array
    {
        return DB::table('stock_movements')->whereIn('type', $types)
            ->groupBy('product_id')->selectRaw('product_id, sum(quantity) as quantity')
            ->pluck('quantity', 'product_id')->map(fn ($quantity) => (int) $quantity)->all();
    }
}
