import type { ProductState, Stock } from './stock'

export type Category = { id: number; name: string; position: number; active: boolean }
export type Product = {
  id: number
  categoryId: number
  name: string
  priceCents: number
  position: number
  active: boolean
  /** Null when unlimited. Missing, like the threshold, in what was received before products had a quantity. */
  initialQuantity?: number | null
  lowStockThreshold?: number
}
/** `stock` is null when unlimited. The state is what the operator says. */
export type ProductOnSale = Product & ProductState & { stock: Stock | null }
export type CategoryOnSale = Category & { products: ProductOnSale[] }

export const isLimited = ({ initialQuantity }: Product) => typeof initialQuantity === 'number'

/**
 * What can be sold, in the order set by the admin. A product of an inactive category is not on sale.
 * `moved` is the sum of the movements of each product, besides its initial quantity.
 */
export function onSale(categories: Category[], products: Product[], moved: Map<number, number>, stateOf: (productId: number) => ProductState): CategoryOnSale[] {
  const active = <T extends Category | Product>(items: T[]) =>
    items.filter((item) => item.active).sort((a, b) => a.position - b.position || a.id - b.id)
  const sorted = active(products).map((product) => ({
    ...product,
    ...stateOf(product.id),
    stock: isLimited(product)
      ? { quantity: product.initialQuantity! + (moved.get(product.id) ?? 0), threshold: product.lowStockThreshold ?? 0 }
      : null,
  }))

  return active(categories)
    .map((category) => ({ ...category, products: sorted.filter(({ categoryId }) => categoryId === category.id) }))
    .filter((category) => category.products.length > 0)
}
