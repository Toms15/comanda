<?php

namespace App\Sync;

use App\Enums\Money;
use App\Enums\OperationType;
use App\Enums\OrderStatus;
use App\Enums\ProductStatus;
use App\Enums\Role;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\Validator;
use Illuminate\Validation\Rule;

/**
 * Something the cashier or the operator has done, as their device wrote it, or a count made by the admin. The rules are the same as in
 * frontend/src/operations.ts: the device checks before saving, so a paid order is never refused here.
 */
final readonly class Operation
{
    public const UUID = 'regex:/\A[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\z/';

    /** The last moment JavaScript can show: no clock goes further. */
    private const MAX_TIME = 8_640_000_000_000_000;

    private const MAX_NUMBER = 999999;

    private const MAX_SEQUENCE = 1_000_000;

    /** Of one line of an order, or of one load. */
    private const MAX_QUANTITY = 999;

    private const MAX_ADJUSTMENT = 999_999;

    /** The ids of the counts come from it, and from the product and the sequence. The same as in frontend/src/operations.ts. */
    private const ADJUSTMENTS = 'c0a1e7d0-5f1b-4c7e-9a52-3b7f1d8e6a90';

    /** The admin works from any browser, which has no id. */
    private const NO_DEVICE = '00000000-0000-0000-0000-000000000000';

    /** The largest integer JavaScript can read exactly. */
    private const MAX_PRODUCT_ID = 9_007_199_254_740_991;

    /** @param array<string, mixed> $data */
    private function __construct(
        public string $id,
        public OperationType $type,
        public Role $author,
        public string $device,
        public int $at,
        public array $data,
        /** That of the seat of its device: see App\Sync\Seats. Left out when it is 0, as in the operations made before the seats. */
        public int $generation = 0,
    ) {}

    public function withGeneration(int $generation): self
    {
        return new self($this->id, $this->type, $this->author, $this->device, $this->at, $this->data, $generation);
    }

    /** Null when it is malformed. */
    public static function read(mixed $input): ?self
    {
        $type = is_array($input) && is_string($input['type'] ?? null) ? OperationType::tryFrom($input['type']) : null;
        if (! $type) {
            return null;
        }
        $validator = Validator::make($input, [
            'id' => ['bail', 'required', 'string', self::UUID],
            'type' => ['required'],
            'author' => ['required', 'string', Rule::in(array_column($type->authors(), 'value'))],
            'device' => ['bail', 'required', 'string', self::UUID],
            'at' => ['required', 'integer:strict', 'min:0', 'max:'.self::MAX_TIME],
            'generation' => ['sometimes', 'required', 'integer:strict', 'min:1', 'max:'.self::MAX_SEQUENCE],
            'data' => ['required', 'array'],
            ...Arr::prependKeysWith(self::dataRules($type, Arr::get($input, 'data.kind')), 'data.'),
        ]);

        if ($validator->fails()) {
            return null;
        }
        $operation = self::fromLog($validator->validated());

        return $operation->isConsistent() ? $operation : null;
    }

    /**
     * An order can only be cancelled once, and closed once: two devices doing it give the same id, and the server keeps the
     * first. So do two counts that come after the same one. Pieces that are known to have been delivered do not go back to stock.
     */
    private function isConsistent(): bool
    {
        return match ($this->type) {
            OperationType::OrderCancel => $this->id === NameUuid::of($this->data['order_id'], 'cancel')
                && ! ($this->data['restock'] && isset($this->data['money'])),
            OperationType::OrderResolve => $this->id === NameUuid::of($this->data['order_id'], 'resolve'),
            OperationType::StockAdjustment => $this->id === self::adjustmentId($this->data['product_id'], $this->data['sequence']),
            default => true,
        };
    }

    /** A count made by the admin, now. */
    public static function adjustment(int $productId, int $quantity, int $sequence): self
    {
        return new self(
            self::adjustmentId($productId, $sequence),
            OperationType::StockAdjustment,
            Role::Admin,
            self::NO_DEVICE,
            now()->getTimestampMs(),
            ['product_id' => $productId, 'quantity' => $quantity, 'sequence' => $sequence],
        );
    }

    private static function adjustmentId(int $productId, int $sequence): string
    {
        return NameUuid::of(self::ADJUSTMENTS, "adjustment:$productId:$sequence");
    }

    /** @param array<string, mixed> $operation */
    public static function fromLog(array $operation): self
    {
        return new self(
            $operation['id'],
            OperationType::from($operation['type']),
            Role::from($operation['author']),
            $operation['device'],
            $operation['at'],
            $operation['data'],
            $operation['generation'] ?? 0,
        );
    }

    /** @return array<string, mixed> */
    public function toArray(): array
    {
        return [
            'id' => $this->id,
            'type' => $this->type->value,
            'author' => $this->author->value,
            'device' => $this->device,
            'at' => $this->at,
            ...($this->generation > 0 ? ['generation' => $this->generation] : []),
            'data' => $this->data,
        ];
    }

    /**
     * What makes two operations with the same id the same operation. Without the customer's name, the note and the reason, which
     * can be removed after the event, and without the device and its generation, which are not what was sold: an older server has dropped the generation. Two devices may make the same
     * correction, count or cancellation, with the same id: when is not what they disagree on.
     *
     * @return array<string, mixed>
     */
    public function content(): array
    {
        $shared = in_array($this->type, [OperationType::OrderCancel, OperationType::OrderResolve, OperationType::StockAdjustment], true)
            || ($this->data['kind'] ?? null) === 'correction';

        return self::sortFields([
            'type' => $this->type->value,
            ...($shared ? [] : ['at' => $this->at]),
            'data' => Arr::except($this->data, ['customer', 'note', 'reason']),
        ]);
    }

    /**
     * The order of the fields means nothing, and MySQL changes it. The order of the lines stays.
     *
     * @param  array<mixed>  $value
     * @return array<mixed>
     */
    private static function sortFields(array $value): array
    {
        if (! array_is_list($value)) {
            ksort($value);
        }

        return array_map(fn (mixed $item) => is_array($item) ? self::sortFields($item) : $item, $value);
    }

    /** @return array<string, list<mixed>> */
    private static function dataRules(OperationType $type, mixed $kind): array
    {
        $number = ['required', 'integer:strict', 'min:1', 'max:'.self::MAX_NUMBER];
        $product = ['required', 'integer:strict', 'min:1', 'max:'.self::MAX_PRODUCT_ID];
        $quantity = ['required', 'integer:strict', 'min:1', 'max:'.self::MAX_QUANTITY];
        $sequence = ['required', 'integer:strict', 'min:1', 'max:'.self::MAX_SEQUENCE];

        return match ($type) {
            OperationType::EveningOpen => ['first_number' => $number],
            OperationType::EveningClose, OperationType::EveningReopen => [
                'evening_id' => ['bail', 'required', 'string', self::UUID],
                'sequence' => $sequence,
            ],
            OperationType::OrderCreate => [
                'evening_id' => ['bail', 'required', 'string', self::UUID],
                'number' => $number,
                'customer' => ['required', 'string', 'max:40'],
                // Left out when there is none, as in the orders made before notes existed.
                'note' => ['sometimes', 'required', 'string', 'max:140'],
                'lines' => ['bail', 'required', 'list', 'max:100'],
                'lines.*' => ['array'],
                'lines.*.product_id' => $product,
                'lines.*.name' => ['required', 'string', 'max:40'],
                'lines.*.price_cents' => ['required', 'integer:strict', 'min:0', 'max:99999'],
                'lines.*.quantity' => $quantity,
            ],
            OperationType::OrderCancel => [
                'order_id' => ['bail', 'required', 'string', self::UUID],
                'restock' => ['required', 'boolean:strict'],
                // Both left out when there is none. The outcome is only for an order known to have been delivered.
                'reason' => ['sometimes', 'required', 'string', 'max:140'],
                'money' => ['sometimes', 'bail', 'required', 'string', Rule::enum(Money::class)],
            ],
            OperationType::OrderResolve => [
                'order_id' => ['bail', 'required', 'string', self::UUID],
                'money' => ['bail', 'required', 'string', Rule::enum(Money::class)],
            ],
            OperationType::OrderReceived => ['order_id' => ['bail', 'required', 'string', self::UUID]],
            OperationType::OrderStatus => [
                'order_id' => ['bail', 'required', 'string', self::UUID],
                'status' => ['bail', 'required', 'string', Rule::enum(OrderStatus::class)],
                'sequence' => $sequence,
            ],
            // A correction says which load it is about, and leaves the state of the product as it is: so it has no sequence.
            OperationType::StockMovement => $kind === 'correction' ? [
                'product_id' => $product,
                'kind' => ['required'],
                'quantity' => ['required', 'integer:strict', 'min:-'.self::MAX_QUANTITY, 'max:-1'],
                'corrects' => ['bail', 'required', 'string', self::UUID],
            ] : [
                'product_id' => $product,
                'kind' => ['bail', 'required', 'string', 'in:load'],
                'quantity' => $quantity,
                'sequence' => $sequence,
            ],
            // Without the pieces counted: what was known may be wrong, and only the difference adds up with what arrives later.
            OperationType::StockAdjustment => [
                'product_id' => $product,
                'quantity' => ['bail', 'required', 'integer:strict', 'min:-'.self::MAX_ADJUSTMENT, 'max:'.self::MAX_ADJUSTMENT, 'not_in:0'],
                'sequence' => $sequence,
            ],
            OperationType::ProductStatus => [
                'product_id' => $product,
                'status' => ['bail', 'required', 'string', Rule::enum(ProductStatus::class)],
                'sequence' => $sequence,
                // How many are being made. Left out when nobody knows.
                'expected' => ['sometimes', ...$quantity],
            ],
        };
    }
}
