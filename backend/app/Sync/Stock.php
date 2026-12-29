<?php

namespace App\Sync;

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
     * One movement for each product, however many lines it is on. The ids come from the order, so it can only count once.
     *
     * @param  list<array{product_id: int, quantity: int}>  $lines
     */
    public static function sell(string $orderId, array $lines): void
    {
        $sold = [];
        foreach ($lines as ['product_id' => $productId, 'quantity' => $quantity]) {
            $sold[$productId] = ($sold[$productId] ?? 0) + $quantity;
        }
        DB::table('stock_movements')->insertOrIgnore(array_map(fn (int $productId, int $quantity) => [
            'id' => self::movementId($orderId, "sale:$productId"),
            'product_id' => $productId,
            'type' => 'sale',
            'quantity' => -$quantity,
            'order_id' => $orderId,
        ], array_keys($sold), $sold));
    }

    /** A load, or its correction, with the id its device gave it: so it can only count once. */
    public static function move(Operation $operation): void
    {
        DB::table('stock_movements')->insertOrIgnore([
            'id' => $operation->id,
            'product_id' => $operation->data['product_id'],
            'type' => $operation->data['kind'],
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
     * How many have been sold, from the sales alone: loads and corrections do not count.
     *
     * @return array<int, int> By product id. Those never sold are missing.
     */
    public static function sold(): array
    {
        return array_map(fn (int $quantity) => -$quantity, self::sumOf(['sale']));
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
     * @param  list<string>  $types
     * @return array<int, int> By product id.
     */
    private static function sumOf(array $types): array
    {
        return DB::table('stock_movements')->whereIn('type', $types)
            ->groupBy('product_id')->selectRaw('product_id, sum(quantity) as quantity')
            ->pluck('quantity', 'product_id')->map(fn ($quantity) => (int) $quantity)->all();
    }

    /** A version 5 UUID, with the id of the order as its namespace. Any id the operations allow will do. */
    private static function movementId(string $orderId, string $name): string
    {
        $hash = sha1(hex2bin(str_replace('-', '', $orderId)).$name);
        $variant = dechex(hexdec($hash[16]) & 0x3 | 0x8);

        return implode('-', [
            substr($hash, 0, 8), substr($hash, 8, 4), '5'.substr($hash, 13, 3), $variant.substr($hash, 17, 3), substr($hash, 20, 12),
        ]);
    }
}
