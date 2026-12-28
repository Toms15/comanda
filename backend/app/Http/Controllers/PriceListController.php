<?php

namespace App\Http\Controllers;

use App\Models\Category;
use App\Models\Product;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

/**
 * Every change answers with the whole price list, so a device also sees what the others have changed.
 * Updates touch only the fields they receive: two devices editing different fields never overwrite each other.
 * Nothing is deleted: past orders refer to products by id, so what is no longer sold is deactivated.
 */
class PriceListController extends Controller
{
    private const MAX_NAME_LENGTH = 40;

    private const MAX_PRICE_CENTS = 99999;

    public function show(): JsonResponse
    {
        $categories = Category::with('products')->orderBy('position')->orderBy('id')->get();

        return response()->json(['categories' => $categories->map(fn (Category $category) => [
            ...$category->only('id', 'name', 'active'),
            'products' => $category->products->map->only('id', 'name', 'price_cents', 'active'),
        ])]);
    }

    public function storeCategory(Request $request): JsonResponse
    {
        Category::create([...$this->validateCategory($request), 'position' => Category::max('position') + 1]);

        return $this->show();
    }

    public function updateCategory(Request $request, Category $category): JsonResponse
    {
        $category->update($this->validateCategory($request, $category));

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
        Product::create([...$fields, 'position' => $this->endOf($fields['category_id'])]);

        return $this->show();
    }

    public function updateProduct(Request $request, Product $product): JsonResponse
    {
        $product->fill($this->validateProduct($request, $product));
        if ($product->isDirty('category_id')) {
            $product->position = $this->endOf($product->category_id);
        }
        $product->save();

        return $this->show();
    }

    public function orderProducts(Request $request, Category $category): JsonResponse
    {
        $this->reorder($request, $category->products());

        return $this->show();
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

        DB::transaction(function () use ($items, $ids) {
            $current = $items->lockForUpdate()->get()->keyBy('id');

            abort_unless(
                count($ids) === $current->count() && $current->has($ids),
                409,
                'Il listino è cambiato da un altro dispositivo: ricaricalo e riprova.',
            );

            foreach ($ids as $index => $id) {
                $current[$id]->update(['position' => $index + 1]);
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
            'name.unique' => 'Esiste già una categoria con questo nome. Cambia nome o modifica quella.',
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
        ], [
            ...$this->messages(),
            'name.unique' => 'Esiste già un prodotto con questo nome, forse non attivo. Cambia nome o modifica quello.',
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
        ];
    }
}
