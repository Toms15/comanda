import type { Line } from './cart'
import type { OrderRecord, ProductRecord } from './merge'
import type { CategoryOnSale, ProductOnSale } from './on-sale'
import type { ProductStatus, ProductStatusChange, StockAdjustment, StockMovement } from './operations'
import { nameUuid } from './uuid'

// The stock of a product is the sum of its movements, which are only ever added: the initial quantity set by the admin,
// which comes with the product, those made by the orders, the operator's loads with their corrections, and the counts. All of them count,
// also of an unlimited product, so the result does not depend on when the admin gave it a quantity.
// The server does the same in backend/app/Sync/Stock.php: both are tested on shared/stock-cases.json.

/**
 * A change of the quantity of a product. That of an order has an id that comes from the order, that of the operator, or a count, the id of
 * its operation, kept here: so each can only count once. `scanned`: the cashier has read it on this device from the operator's screen.
 */
export type Movement = { id: string; productId: number; quantity: number; orderId?: string; operation?: StockMovement | StockAdjustment; scanned?: true }

export type Stock = { quantity: number; threshold: number }

/** What the operator says about a product. `expected` is how many are being made, if known. */
export type ProductState = { status: ProductStatus; expected: number | null }

/**
 * The movements made by an order: one for each product, however many lines it is on. Those of its cancellation come only when
 * the pieces go back, and are taken away again when the cashier closes the matter of a delivery nobody knew of. Whether it is
 * still delivered makes no difference: so they depend only on what has been said, and not on when.
 */
export function movementsOf({ id: orderId, create, cancel, resolve }: OrderRecord): Movement[] {
  const sold = new Map<number, number>()
  for (const { product_id: productId, quantity } of create?.data.lines ?? []) {
    sold.set(productId, (sold.get(productId) ?? 0) + quantity)
  }
  const move = (kind: 'sale' | 'return' | 'compensation', sign: 1 | -1) =>
    [...sold].map(([productId, quantity]) => ({ id: nameUuid(orderId, `${kind}:${productId}`), orderId, productId, quantity: sign * quantity }))
  const returned = cancel?.data.restock === true
  return [...move('sale', -1), ...(returned ? move('return', 1) : []), ...(returned && resolve ? move('compensation', -1) : [])]
}

export const movementOf = (operation: StockMovement | StockAdjustment): Movement => ({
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

/** The last count of the product: the next one takes the following sequence. */
export const lastAdjustment = (movements: Movement[]) =>
  movements
    .flatMap(({ operation }) => (operation?.type === 'stock.adjustment' ? operation : []))
    .reduce<StockAdjustment | null>((last, other) => (last && last.data.sequence > other.data.sequence ? last : other), null)

/**
 * `quantity` is what was loaded, `actual` what is left of it after the corrections. `counted`: the product has been counted
 * since, so a mistake in the load may have been made up for. Nobody knows: this goes by the clocks, and who counted may not
 * have received the load yet. It is only for a warning.
 */
export type Load = { id: string; at: number; quantity: number; actual: number; counted: boolean }

/** The loads among these movements, the latest first. */
export function loadsOf(movements: Movement[]): Load[] {
  const corrected = new Map<string, number>()
  for (const { operation, quantity } of movements) {
    if (operation?.type !== 'stock.movement' || operation.data.kind !== 'correction') continue
    const { corrects } = operation.data
    corrected.set(corrects, (corrected.get(corrects) ?? 0) + quantity)
  }
  const countedAt = Math.max(...movements.map(({ operation }) => (operation?.type === 'stock.adjustment' ? operation.at : -Infinity)))
  return movements
    .flatMap(({ id, quantity, operation }) =>
      operation?.type === 'stock.movement' && operation.data.kind === 'load'
        ? { id, at: operation.at, quantity, actual: quantity + (corrected.get(id) ?? 0), counted: countedAt > operation.at }
        : [],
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

/** Something the operator has said about a product, for the cashier to notice. */
export type StockNews = { id: string; productId: number; kind: 'movement' | 'state'; quantity: number }

export const newsOf = ({ id, type, data }: StockMovement | ProductStatusChange): StockNews => ({
  id,
  productId: data.product_id,
  ...(type === 'stock.movement' ? { kind: 'movement', quantity: data.quantity } : { kind: 'state', quantity: 0 }),
})

/** What has changed of a product. `mark` is for its place in the grid, null when what is always there already says it. */
export type Change = { productId: number; name: string; text: string; mark: string | null; less: boolean }

/** One for each product on sale, however much has been said about it, the latest first. The state is the one of now. */
export function changesOf(news: StockNews[], priceList: CategoryOnSale[]): Change[] {
  const onSale = new Map(priceList.flatMap(({ products }) => products).map((product) => [product.id, product]))
  const latestFirst = new Set(news.map(({ productId }) => productId).reverse())
  return [...latestFirst].flatMap((productId) => {
    const product = onSale.get(productId)
    if (!product) return []
    const about = news.filter((item) => item.productId === productId)
    const moved = about.reduce((sum, { quantity }) => sum + quantity, 0)
    const texts = []
    if (moved > 0) texts.push(moved === 1 ? '1 pezzo pronto' : `${moved} pezzi pronti`)
    else if (moved < 0) texts.push(`carico corretto, ${-moved} in meno`)
    if (about.some(({ kind }) => kind === 'state') && !(moved > 0 && product.status === 'available')) texts.push(stateText(product))
    if (texts.length === 0) texts.push('carico corretto')
    const mark = moved > 0 ? `+${moved} pronti` : moved < 0 ? `${-moved} in meno` : product.status === 'available' && availability(product, 0).state !== 'sold-out' ? 'Disponibile' : null
    return { productId, name: product.name, text: texts.join(', '), mark, less: moved < 0 }
  })
}

function stateText({ status, expected }: ProductState): string {
  if (status === 'available') return 'di nuovo disponibile'
  if (status === 'sold_out') return 'esaurito'
  return expected === null ? 'in rifacimento' : `in rifacimento, ${expected === 1 ? 'previsto 1' : `previsti ${expected}`}`
}
