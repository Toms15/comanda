<?php

namespace App\Sync;

use App\Enums\OperationType;
use App\Enums\OrderStatus;
use App\Enums\ProductStatus;
use App\Enums\Role;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\DB;
use RuntimeException;
use Throwable;

/**
 * Takes in what the devices have done. The result does not depend on the order of arrival, exactly as in
 * frontend/src/merge.ts: both are tested on shared/merge-cases.json.
 *
 * A valid operation is never refused for what it says: it is stored, and what looks wrong is recorded as an anomaly.
 */
final class OperationIntake
{
    /**
     * What one role has read from a QR on the screen of the other, and sends for it: the operator what the cashier has said about an order,
     * the cashier what the operator has said about the stock. It is marked with `via` beside the operation, which stays as its author wrote
     * it. Told to the devices together with the types, so what an older server has refused is sent again.
     */
    public const FROM_QR = ['order.create:qr', 'order.cancel:qr', 'stock.movement:qr', 'stock.adjustment:qr', 'product.status:qr'];

    /** @var array<string, bool> By role and device. */
    private array $outOfSeat = [];

    private function __construct(private readonly SyncLog $log, private readonly ?string $device) {}

    /**
     * Each operation stands on its own. One that is neither accepted nor refused could not be saved because of a problem
     * of the server: the device keeps it and sends it again. If the transaction itself is lost the whole request fails:
     * what is accepted here is always committed.
     *
     * @param  list<mixed>  $inputs
     *                               `device`: the one that sends them, if it says so. It is not always the one that made them: after a backup is restored a
     *                               device sends again whatever it knows.
     * @return array{accepted: list<string>, refused: list<array{id: ?string, reason: string}>}
     */
    public static function receive(array $inputs, Role $sender, ?string $device = null): array
    {
        try {
            return SyncLog::write(fn (SyncLog $log) => (new self($log, $device))->receiveAll($inputs, $sender));
        } catch (Throwable $error) {
            throw self::withoutValues('Operations not saved', $error);
        }
    }

    /**
     * @param  list<mixed>  $inputs
     * @return array{accepted: list<string>, refused: list<array{id: ?string, reason: string}>}
     */
    private function receiveAll(array $inputs, Role $sender): array
    {
        $accepted = [];
        $refused = [];
        foreach ($inputs as $input) {
            $operation = Operation::read($input);
            if (! $operation) {
                $id = is_array($input) && is_string($input['id'] ?? null) ? $input['id'] : null;
                $refused[] = ['id' => $id, 'reason' => 'malformed'];
            } elseif ($operation->author !== $sender && ! self::isFromQr($input, $operation, $sender)) {
                $refused[] = ['id' => $operation->id, 'reason' => 'role'];
            } elseif ($this->save($operation, $sender)) {
                $accepted[] = $operation->id;
            }
        }

        return ['accepted' => $accepted, 'refused' => $refused];
    }

    /** Only what the other device shows. Nothing else of another role is accepted, nor what the admin does, which no QR holds. */
    private static function isFromQr(array $input, Operation $operation, Role $sender): bool
    {
        return ($input['via'] ?? null) === 'qr'
            && in_array("{$operation->type->value}:qr", self::FROM_QR, true)
            && $operation->author === ($sender === Role::Operator ? Role::Cashier : Role::Operator);
    }

    /**
     * MySQL can undo the whole transaction, and not only the failed query: a dropped connection, a deadlock, a full lock
     * table, a lock timeout with innodb_rollback_on_timeout. Then the savepoint is gone too, whatever the error was, and
     * going back to it fails. That error is not caught here, so nothing is written outside the lock and nothing is accepted.
     */
    private function save(Operation $operation, Role $sender): bool
    {
        DB::unprepared('savepoint operation');
        try {
            $this->accept($operation, $sender);

            return true;
        } catch (Throwable $error) {
            DB::unprepared('rollback to savepoint operation');
            report(self::withoutValues("Operation {$operation->id} not saved", $error));

            return false;
        }
    }

    /** A database error quotes the values, so also the customer's name, the note and the reason: neither its message nor the error itself go further. */
    private static function withoutValues(string $message, Throwable $error): RuntimeException
    {
        return new RuntimeException("$message: ".$error::class." {$error->getCode()}");
    }

    private function accept(Operation $operation, Role $sender): void
    {
        $known = $this->log->findOperation($operation->id);
        if ($known) {
            if ($known->content() !== $operation->content()) {
                $this->flag('content-mismatch', ['id' => $operation->id, 'refused' => $operation->content()]);
            }

            return;
        }

        if ($this->device === null && $operation->generation === 0) {
            // An older app that has gone back to work on the device that has the seat drops its generation: without it what it decides
            // would be stored and never count. Everybody has it from the log, so they all agree.
            $operation = $operation->withGeneration(Seats::generationOf($operation->author, $operation->device));
        }
        $this->log->appendOperation($operation);
        $this->flagReplaced($operation, $sender);
        match ($operation->type) {
            OperationType::EveningOpen => $this->openEvening($operation),
            OperationType::EveningClose => $this->changeEvening($operation, closed: true),
            OperationType::EveningReopen => $this->changeEvening($operation, closed: false),
            OperationType::OrderCreate => $this->createOrder($operation, fromQr: $operation->author !== $sender),
            OperationType::OrderCancel => $this->cancelOrder($operation),
            OperationType::OrderResolve => $this->resolveOrder($operation),
            OperationType::OrderReceived => $this->markReceived($operation),
            OperationType::OrderStatus => $this->changeStatus($operation),
            OperationType::StockMovement => $this->moveStock($operation),
            OperationType::StockAdjustment => Stock::move($operation),
            OperationType::ProductStatus => $this->changeProductState($operation, $operation->data['status'], $operation->data['expected'] ?? null),
        };
    }

    /**
     * Only what had not arrived before: an operation sent again is no news. What was read from a QR is up to the device that made it, as
     * if that one had sent it: whoever passes it on has nothing to do with it.
     */
    private function flagReplaced(Operation $operation, Role $sender): void
    {
        $sending = $operation->author === $sender ? $this->device : null;
        $device = $sending ?? $operation->device;
        if ($this->outOfSeat["{$operation->author->value} $device"] ??= Seats::isOutOfSeat($operation->author, $device, identified: $sending !== null)) {
            $this->flag('replaced-device', ['id' => $operation->id, 'type' => $operation->type->value, 'device' => $device]);
        }
    }

    private function openEvening(Operation $operation): void
    {
        DB::table('evenings')->updateOrInsert(['id' => $operation->id], [
            'first_number' => $operation->data['first_number'],
            'opened_at' => $operation->at,
        ]);
    }

    /** It may arrive before the evening itself. Two evenings may be open at once: it has already happened, so nothing is refused. */
    private function changeEvening(Operation $operation, bool $closed): void
    {
        ['evening_id' => $eveningId, 'sequence' => $sequence] = $operation->data;
        $known = DB::table('evenings')->where('id', $eveningId)->first();
        if ($known && ! $this->comesAfter($operation, $known->state_generation ?? 0, $known->state_sequence, $known->state_at, $known->state_operation_id)) {
            return;
        }
        DB::table('evenings')->updateOrInsert(['id' => $eveningId], [
            'closed' => $closed,
            ...self::generation('state_generation', $operation),
            'state_sequence' => $sequence,
            'state_at' => $operation->at,
            'state_operation_id' => $operation->id,
        ]);
    }

    private function createOrder(Operation $operation, bool $fromQr): void
    {
        ['evening_id' => $eveningId, 'number' => $number, 'lines' => $lines] = $operation->data;

        // With every column there is: until the migration that adds the closing is run, an order must be stored all the same.
        $evening = DB::table('evenings')->where('id', $eveningId)->first();
        if (! $evening) {
            DB::table('evenings')->insert(['id' => $eveningId]);
            // From a QR it is as it should be: the cashier without network, who has the evening, sends it later.
            if (! $fromQr) {
                $this->flag('unknown-evening', ['evening_id' => $eveningId, 'order_id' => $operation->id]);
            }
        } elseif ($evening->closed ?? false) {
            // By the order of arrival, not by the clocks: what was made before the closing on the same device is sent before it.
            $this->flag('order-after-close', ['evening_id' => $eveningId, 'order_id' => $operation->id]);
        }
        $this->flagSameNumber($operation->id, $number);
        $this->flagNotOnSale($operation->id, array_column($lines, 'product_id'));

        // Something about this order may have arrived before it.
        DB::table('orders')->updateOrInsert(['id' => $operation->id], [
            'evening_id' => $eveningId,
            'number' => $number,
            'confirmed_at' => $operation->at,
            ...Arr::only($operation->data, ['customer', 'note']),
        ]);
        DB::table('order_lines')->insert(array_map(fn (array $line, int $index) => [
            'order_id' => $operation->id,
            'position' => $index + 1,
            'product_id' => $line['product_id'],
            'name' => $line['name'],
            'price_cents' => $line['price_cents'],
            'quantity' => $line['quantity'],
        ], $lines, array_keys($lines)));
        if ($this->moveOrderStock($operation->id) !== 'returned') {
            $this->flagBelowZero($operation->id, array_column($lines, 'product_id'));
        }
    }

    /** It says nothing of the preparation, which is up to the operator. */
    private function cancelOrder(Operation $operation): void
    {
        ['order_id' => $orderId, 'restock' => $restock] = $operation->data;
        DB::table('orders')->updateOrInsert(['id' => $orderId], [
            'cancelled_at' => $operation->at,
            'cancel_restock' => $restock,
            'cancel_reason' => $operation->data['reason'] ?? null,
            'cancel_money' => $operation->data['money'] ?? null,
        ]);
        $this->flagTwoOutcomes($orderId);
        $this->moveOrderStock($orderId);
    }

    /** Kept whatever the state of the order: it says where the money is, which nobody else knows. */
    private function resolveOrder(Operation $operation): void
    {
        ['order_id' => $orderId, 'money' => $money] = $operation->data;
        DB::table('orders')->updateOrInsert(['id' => $orderId], ['resolved_money' => $money]);
        $this->flagTwoOutcomes($orderId);
        // The pieces that had gone back may have been sold in the meantime.
        if ($this->moveOrderStock($orderId) === 'compensated') {
            $this->flagBelowZero($orderId, DB::table('order_lines')->where('order_id', $orderId)->pluck('product_id')->all());
        }
    }

    /** Two devices of the cashier have given a different one: the later word counts. */
    private function flagTwoOutcomes(string $orderId): void
    {
        $order = DB::table('orders')->where('id', $orderId)->first(['cancel_money', 'resolved_money']);
        if ($order->cancel_money && $order->resolved_money && $order->cancel_money !== $order->resolved_money) {
            $this->flag('money-mismatch', ['order_id' => $orderId]);
        }
    }

    /** Adds the movements that what is known of the order calls for, and tells where its pieces have ended up. */
    private function moveOrderStock(string $orderId): string
    {
        $order = $this->findOrder($orderId);
        $returned = (bool) ($order->cancel_restock ?? false);
        $compensated = $returned && $order->resolved_money !== null;
        // None until the order itself arrives.
        $lines = DB::table('order_lines')->where('order_id', $orderId)->orderBy('position')->get(['product_id', 'quantity']);
        Stock::moveOrder($orderId, $lines->map(fn (object $line) => (array) $line)->all(), $returned, $compensated);

        return $compensated ? 'compensated' : ($returned ? 'returned' : 'sold');
    }

    /**
     * With every column there is, and none by name: until the migration that adds the cancellations is run, an order must be
     * stored all the same.
     */
    private function findOrder(string $orderId): ?object
    {
        return DB::table('orders')->where('id', $orderId)->first();
    }

    /** Somebody has paid and is still waiting: as `isOpen` in frontend/src/open-orders.ts. */
    private static function isOpen(object $order): bool
    {
        return $order->status !== OrderStatus::Delivered->value && ($order->cancelled_at ?? null) === null;
    }

    /** The operator may say it more than once: the first time counts. */
    private function markReceived(Operation $operation): void
    {
        $order = DB::table('orders')->where('id', $operation->data['order_id']);
        $known = $order->value('received_at');
        DB::table('orders')->updateOrInsert(['id' => $operation->data['order_id']], [
            'received_at' => min($known ?? $operation->at, $operation->at),
        ]);
    }

    private function changeStatus(Operation $operation): void
    {
        ['order_id' => $orderId, 'status' => $status, 'sequence' => $sequence] = $operation->data;
        $known = DB::table('orders')->where('id', $orderId)->first();
        if ($known && ! $this->comesAfter($operation, $known->status_generation ?? 0, $known->status_sequence, $known->status_at, $known->status_operation_id)) {
            return;
        }
        DB::table('orders')->updateOrInsert(['id' => $orderId], [
            'status' => $status,
            ...self::generation('status_generation', $operation),
            'status_sequence' => $sequence,
            'status_at' => $operation->at,
            'status_operation_id' => $operation->id,
        ]);
        // It had been delivered by mistake: its number may have been given to somebody else in the meantime.
        if ($known?->number && $known->status === OrderStatus::Delivered->value) {
            $this->flagSameNumber($orderId, $known->number);
        }
    }

    /** A load also puts the product back on sale. A correction only changes the quantity. */
    private function moveStock(Operation $operation): void
    {
        Stock::move($operation);
        if ($operation->data['kind'] === 'load') {
            $this->changeProductState($operation, ProductStatus::Available->value);
        }
    }

    /** States and loads of a product share one sequence: that is how an old state never hides a newer load. */
    private function changeProductState(Operation $operation, string $status, ?int $expected = null): void
    {
        ['product_id' => $productId, 'sequence' => $sequence] = $operation->data;
        $known = DB::table('product_states')->where('product_id', $productId)->first();
        if ($known && ! $this->comesAfter($operation, $known->generation ?? 0, $known->sequence, $known->at, $known->operation_id)) {
            return;
        }
        DB::table('product_states')->updateOrInsert(['product_id' => $productId], [
            'status' => $status,
            'expected' => $expected,
            ...self::generation('generation', $operation),
            'sequence' => $sequence,
            'at' => $operation->at,
            'operation_id' => $operation->id,
        ]);
    }

    /**
     * Left out when it is 0: then the one stored is 0 too, or it would have won. So until the migration that adds the seats is
     * run nothing changes.
     *
     * @return array<string, int>
     */
    private static function generation(string $column, Operation $operation): array
    {
        return $operation->generation > 0 ? [$column => $operation->generation] : [];
    }

    /**
     * What the latest device says counts, and then the highest sequence, whatever the order of arrival. Two devices of the same generation may use the same one: then the
     * later by their clocks, then the higher id. Any rule would do, as long as every device follows the same one.
     */
    private function comesAfter(Operation $operation, int $generation, int $sequence, ?int $at, ?string $id): bool
    {
        return [$operation->generation, $operation->data['sequence'], $operation->at, $operation->id] >= [$generation, $sequence, $at, $id];
    }

    /**
     * Only if, as far as the server knows, both customers have been waiting at the same time: once an order is delivered or
     * cancelled its number can come back, with a new block of slips. What arrives later does not take the anomaly away.
     */
    private function flagSameNumber(string $orderId, int $number): void
    {
        $order = $this->findOrder($orderId);
        if ($order && ! self::isOpen($order)) {
            return;
        }
        $others = DB::table('orders')->where('number', $number)->where('id', '!=', $orderId)->get()->filter(self::isOpen(...))->pluck('id');
        foreach ($others as $other) {
            $pair = [$orderId, $other];
            sort($pair);
            $this->flag('duplicate-number', ['number' => $number, 'order_ids' => $pair]);
        }
    }

    /** @param list<int> $productIds */
    private function flagNotOnSale(string $orderId, array $productIds): void
    {
        $onSale = DB::table('products')->join('categories', 'categories.id', '=', 'products.category_id')
            ->whereIn('products.id', $productIds)->where('products.active', true)->where('categories.active', true)
            ->pluck('products.id')->all();
        $missing = array_values(array_unique(array_diff($productIds, $onSale)));
        if ($missing) {
            $this->flag('not-on-sale', ['order_id' => $orderId, 'product_ids' => $missing]);
        }
    }

    /** @param list<int> $productIds */
    private function flagBelowZero(string $orderId, array $productIds): void
    {
        $limited = DB::table('products')->whereIn('id', $productIds)->whereNotNull('initial_quantity')->orderBy('id')->pluck('id')->all();
        $stock = Stock::quantities($limited);
        $below = array_values(array_filter($limited, fn (int $id) => $stock[$id] < 0));
        if ($below) {
            $this->flag('stock-below-zero', ['order_id' => $orderId, 'product_ids' => $below]);
        }
    }

    /**
     * Never with the customer's name, the note or the reason.
     *
     * @param  array<string, mixed>  $data
     */
    private function flag(string $type, array $data): void
    {
        $json = json_encode($data, JSON_THROW_ON_ERROR);
        DB::table('anomalies')->insertOrIgnore([
            'type' => $type,
            'data' => $json,
            'fingerprint' => hash('sha256', $type.$json),
        ]);
    }
}
