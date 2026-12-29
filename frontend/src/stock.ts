import type { Line } from './cart'
import type { OrderRecord } from './merge'
import type { CategoryOnSale } from './on-sale'
import { nameUuid } from './uuid'

// The stock of a product is the sum of its movements, which are only ever added: the initial quantity set by the admin,
// which comes with the product, and those made by the orders. Every sale counts, also of an unlimited product, so the
// result does not depend on when the admin gave it a quantity.
// The server does the same in backend/app/Sync/Stock.php: both are tested on shared/stock-cases.json.

/** A change of the quantity of a product made by an order. Its id comes from the order, so it can only count once. */
export type Movement = { id: string; orderId: string; productId: number; quantity: number }

export type Stock = { quantity: number; threshold: number }

/** The movements made by an order: one for each product, however many lines it is on. */
export function movementsOf({ id: orderId, create }: OrderRecord): Movement[] {
  const sold = new Map<number, number>()
  for (const { product_id: productId, quantity } of create?.data.lines ?? []) {
    sold.set(productId, (sold.get(productId) ?? 0) + quantity)
  }
  return [...sold].map(([productId, quantity]) => ({
    id: nameUuid(orderId, `sale:${productId}`),
    orderId,
    productId,
    quantity: -quantity,
  }))
}

export const sumOf = (movements: Movement[]) => movements.reduce((sum, { quantity }) => sum + quantity, 0)

export type Availability =
  | { state: 'unlimited' }
  /** `low`: under the threshold. `sold-out`: it can only be sold by forcing. `left` goes below zero too. */
  | { state: 'available' | 'low' | 'sold-out'; left: number }

/** What the cashier can still add to the cart, as far as this device knows. */
export function availability(stock: Stock | null, inCart: number): Availability {
  if (!stock) return { state: 'unlimited' }
  const left = stock.quantity - inCart
  return { state: left <= 0 ? 'sold-out' : left < stock.threshold ? 'low' : 'available', left }
}

export type Shortage = { productId: number; name: string; wanted: number; left: number }

/** The products of which the cart holds more than there are. */
export function notEnough(lines: Line[], priceList: CategoryOnSale[]): Shortage[] {
  const stocks = new Map(priceList.flatMap(({ products }) => products).map(({ id, stock }) => [id, stock]))
  return lines.flatMap(({ productId, name, quantity: wanted }) => {
    const stock = stocks.get(productId)
    if (!stock || wanted === 0 || wanted <= stock.quantity) return []
    return { productId, name, wanted, left: Math.max(stock.quantity, 0) }
  })
}
