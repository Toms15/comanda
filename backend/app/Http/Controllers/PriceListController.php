<?php

namespace App\Http\Controllers;

use App\Enums\ProductStatus;
use App\Enums\Role;
use App\Models\Category;
use App\Models\Product;
use App\Sync\Operation;
use App\Sync\Presence;
use App\Sync\Seats;
use App\Sync\Stock;
use App\Sync\SyncLog;
use Closure;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

/**
 * Every change answers with the whole price list, so a device also sees what the others have changed.
 * Updates touch only the fields they receive: two devices editing different fields never overwrite each other.
 * Every write also goes to the log, in the same transaction: that is how it reaches cashier and operator.
 * Nothing is deleted: past orders refer to products by id, so what is no longer sold is deactivated.
 */
class PriceListController extends Controller
{
    private const CATEGORY_NAME_TAKEN = 'Esiste già una categoria con questo nome. '
        .'Maiuscole, accenti ed emoji non bastano a distinguerla: cambia nome o modifica quella.';

    private const PRODUCT_NAME_TAKEN = 'Esiste già un prodotto con questo nome, forse non attivo. '
        .'Maiuscole, accenti ed emoji non bastano a distinguerlo: cambia nome o modifica quello.';

    private const MAX_NAME_LENGTH = 40;

    private const MAX_PRICE_CENTS = 99999;

    private const MAX_QUANTITY = 99999;

    public function show(): JsonResponse
    {
        $categories = Category::with('products')->orderBy('position')->orderBy('id')->get();
        $stock = Stock::quantities();
        $sold = Stock::sold();
        $loaded = Stock::loaded();
        $adjusted = Stock::adjusted();
        $lastAdjustments = Stock::lastAdjustments();
        $undelivered = Stock::undelivered();
        $statuses = DB::table('product_states')->pluck('status', 'product_id');

        return response()->json(['categories' => $categories->map(fn (Category $category) => [
            ...$category->only('id', 'name', 'active'),
            'products' => $category->products->map(fn (Product $product) => [
                ...$product->only('id', 'name', 'price_cents', 'active', 'initial_quantity', 'low_stock_threshold'),
                'stock' => $stock[$product->id] ?? 0,
                // These three also when it is unlimited: the admin needs them to choose a quantity.
                'sold' => $sold[$product->id] ?? 0,
                'loaded' => $loaded[$product->id] ?? 0,
                'adjusted' => $adjusted[$product->id] ?? 0,
                // These two to count it.
                'last_adjustment' => $lastAdjustments[$product->id] ?? 0,
                'undelivered' => $undelivered[$product->id] ?? 0,
                'status' => $statuses[$product->id] ?? ProductStatus::Available->value,
            ]),
        ]),
            'evening_open' => $this->isEveningOpen(),
            // Milliseconds, or null if never: see App\Sync\Presence.
            'cashier_seen_ago' => Presence::ago(Role::Cashier),
            'operator_seen_ago' => Presence::ago(Role::Operator),
            'awaited' => Seats::awaited(),
        ]);
    }

    public function storeCategory(Request $request): JsonResponse
    {
        $fields = $this->validateCategory($request);
        $this->write(function (SyncLog $log) use ($fields) {
            $this->save($log, new Category([...$fields, 'position' => Category::max('position') + 1]));
        }, self::CATEGORY_NAME_TAKEN);

        return $this->show();
    }

    public function updateCategory(Request $request, Category $category): JsonResponse
    {
        $fields = $this->validateCategory($request, $category);
        $this->write(function (SyncLog $log) use ($category, $fields) {
            $this->save($log, $category->refresh()->fill($fields));
        }, self::CATEGORY_NAME_TAKEN);

        return $this->show();
    }

    public function orderCategories(Request $request): JsonResponse
    {
        $this->reorder($request, Category::query());

        return $this->show();
    }

    public function storeProduct(Request $request): JsonResponse
    {
        $fields = $this->validateProduct($request);
        $this->write(function (SyncLog $log) use ($fields) {
            $this->save($log, new Product([...$fields, 'position' => $this->endOf($fields['category_id'])]));
        }, self::PRODUCT_NAME_TAKEN);

        return $this->show();
    }

    public function updateProduct(Request $request, Product $product): JsonResponse
    {
        $fields = $this->validateProduct($request, $product);
        $this->write(function (SyncLog $log) use ($product, $fields) {
            $product->refresh()->fill($fields);
            if ($product->isDirty('category_id')) {
                $product->position = $this->endOf($product->category_id);
            }
            $this->save($log, $product);
        }, self::PRODUCT_NAME_TAKEN);

        return $this->show();
    }

    public function orderProducts(Request $request, Category $category): JsonResponse
    {
        $this->reorder($request, $category->products());

        return $this->show();
    }

    /**
     * The pieces counted become a movement, which is the difference with the stock the admin has seen: if that is no longer the
     * stock, nothing is saved and it is asked again. Sent again after a lost answer, it has the same sequence and so the same id.
     */
    public function countProduct(Request $request, Product $product): JsonResponse
    {
        ['counted' => $counted, 'stock' => $seen, 'sequence' => $sequence] = $request->validate([
            'counted' => ['bail', 'required', 'integer:strict', 'min:0', 'max:'.self::MAX_QUANTITY],
            'stock' => ['bail', 'required', 'integer:strict', 'min:-900000', 'max:999999'],
            'sequence' => ['bail', 'required', 'integer:strict', 'min:1', 'max:1000000'],
        ]);

        SyncLog::write(function (SyncLog $log) use ($product, $counted, $seen, $sequence) {
            $operation = Operation::adjustment($product->id, $counted - $seen, $sequence);
            if ($log->findOperation($operation->id)?->content() === $operation->content()) {
                return;
            }
            abort_if($this->isEveningOpen(), 409, 'Si conta solo a serata chiusa.');
            abort_if($product->refresh()->initial_quantity === null, 409, 'Il prodotto ha scorta illimitata.');
            abort_if(
                $seen !== (Stock::quantities([$product->id])[$product->id] ?? 0)
                    || $sequence !== (Stock::lastAdjustments()[$product->id] ?? 0) + 1,
                409,
                'La giacenza è cambiata.',
            );
            if ($counted !== $seen) {
                $log->appendOperation($operation);
                Stock::move($operation);
            }
        });

        return $this->show();
    }

    /** A replaced device that is broken, or lost, will never say that it has sent everything: only a person knows. */
    public function stopWaiting(int $seat): JsonResponse
    {
        Seats::dismiss($seat);

        return $this->show();
    }

    /** Also one the server only knows from its orders, or opened by mistake beside another. */
    private function isEveningOpen(): bool
    {
        return DB::table('evenings')->where('closed', false)->exists();
    }

    /** Another device can take the name between the validation and the write: only the database knows. */
    private function write(Closure $write, string $nameTaken): void
    {
        try {
            SyncLog::write($write);
        } catch (UniqueConstraintViolationException) {
            throw ValidationException::withMessages(['name' => $nameTaken]);
        }
    }

    /** The entry holds the whole item, not the change: a device needs only the latest one. */
    private function save(SyncLog $log, Category|Product $item): void
    {
        // The database has the same default, but the entry needs it too.
        $item->active ??= true;
        if ($item instanceof Product) {
            $item->low_stock_threshold ??= 0;
        }
        if (! $item->isDirty()) {
            return;
        }
        $initialBefore = $item->getOriginal('initial_quantity');
        $item->save();

        if ($item instanceof Category) {
            $log->append('category', $item->only('id', 'name', 'position', 'active'));
        } else {
            Stock::changeInitial($item->id, $initialBefore, $item->initial_quantity);
            $log->append('product', $item->only(
                'id', 'category_id', 'name', 'price_cents', 'position', 'active', 'initial_quantity', 'low_stock_threshold',
            ));
        }
    }

    private function endOf(int $categoryId): int
    {
        return Product::where('category_id', $categoryId)->max('position') + 1;
    }

    /**
     * Takes the whole order rather than one step, so a repeated request changes nothing more.
     *
     * @param  Builder<Category>|HasMany<Product, Category>  $items
     */
    private function reorder(Request $request, Builder|HasMany $items): void
    {
        $ids = $request->validate([
            'ids' => ['required', 'list'],
            'ids.*' => ['integer:strict', 'distinct'],
        ])['ids'];

        SyncLog::write(function (SyncLog $log) use ($items, $ids) {
            $current = $items->get()->keyBy('id');

            abort_unless(
                count($ids) === $current->count() && $current->has($ids),
                409,
                'Il listino è cambiato da un altro dispositivo: ricaricalo e riprova.',
            );

            foreach ($ids as $index => $id) {
                $this->save($log, $current[$id]->fill(['position' => $index + 1]));
            }
        });
    }

    /**
     * @return array<string, mixed>
     */
    private function validateCategory(Request $request, ?Category $category = null): array
    {
        return $request->validate([
            'name' => $this->nameRules(Category::class, $category),
            'active' => ['sometimes', 'required', 'boolean:strict'],
        ], [
            ...$this->messages(),
            'name.unique' => self::CATEGORY_NAME_TAKEN,
        ]);
    }

    /**
     * @return array<string, mixed>
     */
    private function validateProduct(Request $request, ?Product $product = null): array
    {
        return $request->validate([
            'category_id' => [...$this->presence($product), 'integer:strict', Rule::exists(Category::class, 'id')],
            'name' => $this->nameRules(Product::class, $product),
            'price_cents' => [...$this->presence($product), 'integer:strict', 'min:0', 'max:'.self::MAX_PRICE_CENTS],
            'active' => ['sometimes', 'required', 'boolean:strict'],
            // Null when unlimited.
            'initial_quantity' => ['bail', 'sometimes', 'nullable', 'integer:strict', 'min:0', 'max:'.self::MAX_QUANTITY],
            'low_stock_threshold' => ['bail', 'sometimes', 'required', 'integer:strict', 'min:0', 'max:'.self::MAX_QUANTITY],
        ], [
            ...$this->messages(),
            'name.unique' => self::PRODUCT_NAME_TAKEN,
        ]);
    }

    /**
     * An update may leave a field out, but never empty it.
     *
     * @return list<string>
     */
    private function presence(?object $existing): array
    {
        return $existing ? ['bail', 'sometimes', 'required'] : ['bail', 'required'];
    }

    /**
     * Unique also because, after a lost answer, the admin saves again: it must not create a duplicate.
     *
     * @param  class-string<Category|Product>  $model
     * @return list<mixed>
     */
    private function nameRules(string $model, Category|Product|null $existing): array
    {
        return [
            ...$this->presence($existing),
            'string',
            'max:'.self::MAX_NAME_LENGTH,
            Rule::unique($model, 'name')->ignore($existing),
        ];
    }

    /**
     * @return array<string, string>
     */
    private function messages(): array
    {
        return [
            'name.required' => 'Scrivi il nome.',
            'name.string' => 'Il nome non è valido.',
            'name.max' => 'Il nome può avere al massimo '.self::MAX_NAME_LENGTH.' caratteri.',
            'category_id.required' => 'Scegli una categoria.',
            'category_id.*' => 'Scegli una categoria esistente.',
            'price_cents.required' => 'Scrivi il prezzo.',
            'price_cents.integer' => 'Il prezzo non è valido.',
            'price_cents.min' => 'Il prezzo non può essere negativo.',
            'price_cents.max' => 'Il prezzo massimo è 999,99 €.',
            'active.*' => 'Lo stato non è valido.',
            'initial_quantity.min' => 'La quantità non può essere negativa.',
            'initial_quantity.max' => 'La quantità massima è '.self::MAX_QUANTITY.'.',
            'initial_quantity.*' => 'La quantità non è valida.',
            'low_stock_threshold.required' => 'Scrivi la soglia, oppure 0 per non avere avvisi.',
            'low_stock_threshold.min' => 'La soglia non può essere negativa.',
            'low_stock_threshold.max' => 'La soglia massima è '.self::MAX_QUANTITY.'.',
            'low_stock_threshold.*' => 'La soglia non è valida.',
        ];
    }
}
