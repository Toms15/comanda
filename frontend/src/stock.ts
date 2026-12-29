import type { Line } from './cart'
import type { OrderRecord, ProductRecord } from './merge'
import type { CategoryOnSale, ProductOnSale } from './on-sale'
import type { ProductStatus, StockMovement } from './operations'
import { nameUuid } from './uuid'

// The stock of a product is the sum of its movements, which are only ever added: the initial quantity set by the admin,
// which comes with the product, those made by the orders, and the operator's loads with their corrections. All of them count,
// also of an unlimited product, so the result does not depend on when the admin gave it a quantity.
// The server does the same in backend/app/Sync/Stock.php: both are tested on shared/stock-cases.json.

/**
 * A change of the quantity of a product. That of an order has an id that comes from the order, that of the operator the id of
 * its operation, kept here: so each can only count once.
 */
export type Movement = { id: string; productId: number; quantity: number; orderId?: string; operation?: StockMovement }

export type Stock = { quantity: number; threshold: number }

/** What the operator says about a product. `expected` is how many are being made, if known. */
export type ProductState = { status: ProductStatus; expected: number | null }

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

export const movementOf = (operation: StockMovement): Movement => ({
  id: operation.id,
  productId: operation.data.product_id,
  quantity: operation.data.quantity,
  operation,
})

export const sumOf = (movements: Movement[]) => movements.reduce((sum, { quantity }) => sum + quantity, 0)

export function stateOf(record: ProductRecord | undefined): ProductState {
  if (record?.last?.type !== 'product.status') return { status: 'available', expected: null }
  const { status, expected = null } = record.last.data
  return { status, expected: status === 'reworking' ? expected : null }
}

/** `quantity` is what was loaded, `actual` what is left of it after the corrections. */
export type Load = { id: string; at: number; quantity: number; actual: number }

/** The loads among these movements, the latest first. */
export function loadsOf(movements: Movement[]): Load[] {
  const corrected = new Map<string, number>()
  for (const { operation, quantity } of movements) {
    if (operation?.data.kind !== 'correction') continue
    const { corrects } = operation.data
    corrected.set(corrects, (corrected.get(corrects) ?? 0) + quantity)
  }
  return movements
    .flatMap(({ id, quantity, operation }) =>
      operation?.data.kind === 'load' ? { id, at: operation.at, quantity, actual: quantity + (corrected.get(id) ?? 0) } : [],
    )
    .sort((a, b) => b.at - a.at || (a.id < b.id ? 1 : -1))
}

type Offer = Pick<ProductOnSale, 'stock' | 'status'>

/**
 * How many can be sold without forcing, or null when there is no limit. Being remade changes nothing: what there is can be
 * sold. Marked as sold out there are none, whatever the count says. It goes below zero too.
 */
const sellable = ({ stock, status }: Offer) => (status === 'sold_out' ? Math.min(stock?.quantity ?? 0, 0) : (stock?.quantity ?? null))

export type Availability =
  | { state: 'unlimited' }
  /** `low`: under the threshold. `sold-out`: it can only be sold by forcing. `left` goes below zero too. */
  | { state: 'available' | 'low' | 'sold-out'; left: number }

/** What the cashier can still add to the cart, as far as this device knows. */
export function availability(product: Offer, inCart: number): Availability {
  const quantity = sellable(product)
  if (quantity === null) return { state: 'unlimited' }
  const left = quantity - inCart
  return { state: left <= 0 ? 'sold-out' : left < (product.stock?.threshold ?? 0) ? 'low' : 'available', left }
}

/** `state` tells what the customer can be told: whether more are being made. */
export type Shortage = { productId: number; name: string; wanted: number; left: number; state: ProductState }

export const shortageOf = ({ id: productId, name, stock, status, expected }: ProductOnSale, wanted: number): Shortage => ({
  productId,
  name,
  wanted,
  left: Math.max(sellable({ stock, status }) ?? 0, 0),
  state: { status, expected },
})

/** The products of which the cart holds more than can be sold. */
export function notEnough(lines: Line[], priceList: CategoryOnSale[]): Shortage[] {
  const onSale = new Map(priceList.flatMap(({ products }) => products).map((product) => [product.id, product]))
  return lines.flatMap(({ productId, quantity: wanted }) => {
    const product = onSale.get(productId)
    const quantity = product ? sellable(product) : null
    if (!product || quantity === null || wanted === 0 || wanted <= quantity) return []
    return shortageOf(product, wanted)
  })
}

/** The latest thing the operator has said about a product, for the cashier to notice. */
export type StockNews = { id: string; productId: number; at: number } & (
  | { kind: 'load' | 'correction'; quantity: number }
  | ({ kind: 'state' } & ProductState)
)

/** The latest by the operator's clock, or null when nothing has been said. */
export function latestNews(movements: Movement[], records: ProductRecord[]): StockNews | null {
  const operations = [...movements.map(({ operation }) => operation), ...records.map(({ last }) => last)]
  const latest = operations.reduce((last, other) => {
    if (!last || !other) return last ?? other
    return other.at > last.at || (other.at === last.at && other.id > last.id) ? other : last
  }, undefined)
  if (!latest) return null
  const about = { id: latest.id, productId: latest.data.product_id, at: latest.at }
  if (latest.type === 'stock.movement') return { ...about, kind: latest.data.kind, quantity: latest.data.quantity }
  return { ...about, kind: 'state', ...stateOf({ id: about.productId, last: latest }) }
}
