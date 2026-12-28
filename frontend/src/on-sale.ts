export type Category = { id: number; name: string; position: number; active: boolean }
export type Product = {
  id: number
  categoryId: number
  name: string
  priceCents: number
  position: number
  active: boolean
}
export type CategoryOnSale = Category & { products: Product[] }

/** What can be sold, in the order set by the admin. A product of an inactive category is not on sale. */
export function onSale(categories: Category[], products: Product[]): CategoryOnSale[] {
  const active = <T extends Category | Product>(items: T[]) =>
    items.filter((item) => item.active).sort((a, b) => a.position - b.position || a.id - b.id)
  const sorted = active(products)

  return active(categories)
    .map((category) => ({ ...category, products: sorted.filter(({ categoryId }) => categoryId === category.id) }))
    .filter((category) => category.products.length > 0)
}
