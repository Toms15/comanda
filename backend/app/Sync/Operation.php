<?php

namespace App\Sync;

use App\Enums\OperationType;
use App\Enums\OrderStatus;
use App\Enums\ProductStatus;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\Validator;
use Illuminate\Validation\Rule;

/**
 * Something the cashier or the operator has done, as their device wrote it. The rules are the same as in
 * frontend/src/operations.ts: the device checks before saving, so a paid order is never refused here.
 */
final readonly class Operation
{
    private const UUID = 'regex:/\A[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\z/';

    /** The last moment JavaScript can show: no clock goes further. */
    private const MAX_TIME = 8_640_000_000_000_000;

    private const MAX_NUMBER = 999999;

    private const MAX_SEQUENCE = 1_000_000;

    /** Of one line of an order, or of one load. */
    private const MAX_QUANTITY = 999;

    /** The largest integer JavaScript can read exactly. */
    private const MAX_PRODUCT_ID = 9_007_199_254_740_991;

    /** @param array<string, mixed> $data */
    private function __construct(
        public string $id,
        public OperationType $type,
        public string $device,
        public int $at,
        public array $data,
    ) {}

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
            'author' => ['required', 'string', 'in:'.$type->author()->value],
            'device' => ['bail', 'required', 'string', self::UUID],
            'at' => ['required', 'integer:strict', 'min:0', 'max:'.self::MAX_TIME],
            'data' => ['required', 'array'],
            ...Arr::prependKeysWith(self::dataRules($type, Arr::get($input, 'data.kind')), 'data.'),
        ]);

        return $validator->passes() ? self::fromLog($validator->validated()) : null;
    }

    /** @param array<string, mixed> $operation */
    public static function fromLog(array $operation): self
    {
        return new self(
            $operation['id'],
            OperationType::from($operation['type']),
            $operation['device'],
            $operation['at'],
            $operation['data'],
        );
    }

    /** @return array<string, mixed> */
    public function toArray(): array
    {
        return [
            'id' => $this->id,
            'type' => $this->type->value,
            'author' => $this->type->author()->value,
            'device' => $this->device,
            'at' => $this->at,
            'data' => $this->data,
        ];
    }

    /**
     * What makes two operations with the same id the same operation. Without the customer's name and the note, which can be
     * removed after the event, and without the device, which is not what was sold. Two devices may make the same correction,
     * with the same id: when is not what they disagree on.
     *
     * @return array<string, mixed>
     */
    public function content(): array
    {
        return self::sortFields([
            'type' => $this->type->value,
            ...(($this->data['kind'] ?? null) === 'correction' ? [] : ['at' => $this->at]),
            'data' => Arr::except($this->data, ['customer', 'note']),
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
