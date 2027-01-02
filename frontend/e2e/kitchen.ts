import type { Page } from '@playwright/test'
import { adjustmentId } from '../src/operations'
import { nameUuid } from '../src/uuid'
import { loginAsDevice } from './login'
import { syncNow } from './offline'

const EVENING = 'e0000000-0000-4000-8000-000000000001'
const DEVICE = 'd0000000-0000-4000-8000-000000000001'
const START = Date.UTC(2026, 7, 14, 18)
const idOf = (kind: string, number: number) => `${kind}0000000-0000-4000-8000-${String(number).padStart(12, '0')}`

/** What the cashier has said when cancelling. */
export type Cancelled = { restock?: boolean; reason?: string; money?: string }
export type Example = { number?: number; customer?: string; note?: string; status?: string; received?: boolean; minutesAgo?: number; cancelled?: Cancelled; lines?: [name: string, quantity: number][] }

/** The device at work in place of this one. */
type Rival = { since_ago: number; seen_ago: number | null; queued: number | null }

/** A product on sale: without a quantity it is unlimited. */
export type Stocked = { name: string; quantity?: number; threshold?: number; status?: string; expected?: number }

/**
 * An operator's device whose server only has these orders, numbered from 1: so nothing arrives from the other tests.
 * It accepts what it is sent, until `offline` says otherwise. With `silent` it never answers. Whatever changes here, the app
 * asks at once: how often it does by itself is up to the tests of the sync, and to those with the real server.
 */
export async function openKitchen(page: Page, examples: Example[], { stock = [], pageSize = Infinity, role = 'operator', evening = true }: { stock?: Stocked[]; pageSize?: number; role?: string; evening?: boolean } = {}) {
  const products = [...new Set([...stock.map(({ name }) => name), ...examples.flatMap(({ lines = [['Salamella', 1]] }) => lines.map(([name]) => name))])]
  const now = Date.now()
  const operation = (id: string, type: string, author: string, at: number, data: object) => ({
    type: 'operation',
    data: { id, type, author, device: DEVICE, at, data },
  })
  const entries: { type: string; data: object }[] = [
    ...(stock.length > 0 ? [{ type: 'category', data: { id: 1, name: 'Panini', position: 1, active: true } }] : []),
    ...stock.map(({ name, quantity = null, threshold = 0 }, index) => ({
      type: 'product',
      data: {
        id: index + 1, category_id: 1, name, price_cents: 550, position: index + 1, active: true,
        initial_quantity: quantity, low_stock_threshold: threshold,
      },
    })),
    ...stock.flatMap(({ status, expected }, index) =>
      status ? operation(idOf('9', index + 1), 'product.status', 'operator', START, { product_id: index + 1, status, sequence: 1, ...(expected && { expected }) }) : [],
    ),
    ...(evening ? [operation(EVENING, 'evening.open', 'cashier', START, { first_number: 1 })] : []),
    ...examples.flatMap(({ number: slip, customer, note, status, received = true, minutesAgo = 5, cancelled, lines = [['Salamella', 1]] }, index) => {
      const number = index + 1
      const id = idOf('a', number)
      const at = now - minutesAgo * 60_000 + index
      return [
        operation(id, 'order.create', 'cashier', at, {
          evening_id: EVENING,
          number: slip ?? number,
          customer: customer ?? `Cliente ${number}`,
          ...(note && { note }),
          lines: lines.map(([name, quantity]) => ({ product_id: products.indexOf(name) + 1, name, price_cents: 500, quantity })),
        }),
        ...(received ? [operation(idOf('c', number), 'order.received', 'operator', at, { order_id: id })] : []),
        ...(status ? [operation(idOf('f', number), 'order.status', 'operator', at + 1, { order_id: id, status, sequence: 1 })] : []),
        ...(cancelled ? [operation(nameUuid(id, 'cancel'), 'order.cancel', 'cashier', at + 60_000, { order_id: id, restock: false, ...cancelled })] : []),
      ]
    }),
  ]
  /** Something the server has to say at the next request, as if it came from another device. */
  const arrive = (item: (typeof entries)[number]) => {
    entries.push(item)
    hurry()
  }
  let hurrying = false
  /** Once for all that changes together. */
  const hurry = () => {
    if (hurrying) return
    hurrying = true
    setTimeout(() => {
      hurrying = false
      // The page may be loading, or closed: then it asks by itself.
      syncNow(page).catch(() => {})
    })
  }
  const status = (number: number, status: string, sequence = 5) =>
    arrive(operation(crypto.randomUUID(), 'order.status', 'operator', now, { order_id: idOf('a', number), status, sequence }))
  /** As the cashier does, or another one. */
  const cancel = (number: number, cancelled: Cancelled = {}) =>
    arrive(operation(nameUuid(idOf('a', number), 'cancel'), 'order.cancel', 'cashier', Date.now(), { order_id: idOf('a', number), restock: false, ...cancelled }))
  /** As another device of the cashier would do. */
  const changeEvening = (kind: 'close' | 'reopen', sequence: number) =>
    arrive(operation(crypto.randomUUID(), `evening.${kind}`, 'cashier', Date.now(), { evening_id: EVENING, sequence }))
  const create = (number: number) =>
    arrive(
      operation(idOf('a', number), 'order.create', 'cashier', Date.now(), {
        evening_id: EVENING,
        number,
        customer: `Cliente ${number}`,
        lines: [{ product_id: 1, name: products[0], price_cents: 500, quantity: 1 }],
      }),
    )
  const load = (productId: number, quantity: number, { sequence = 5, at = Date.now() } = {}) =>
    arrive(operation(crypto.randomUUID(), 'stock.movement', 'operator', at, { product_id: productId, kind: 'load', quantity, sequence }))
  const mark = (productId: number, status: string, { sequence = 5, at = Date.now(), ...more }: { sequence?: number; at?: number; expected?: number } = {}) =>
    arrive(operation(crypto.randomUUID(), 'product.status', 'operator', at, { product_id: productId, status, sequence, ...more }))
  /** As the admin would do. */
  const reprice = (productId: number, price_cents: number) => {
    const { data } = entries.find(({ type, data }) => type === 'product' && (data as { id: number }).id === productId)!
    arrive({ type: 'product', data: { ...data, price_cents } })
  }
  /** As another device of the operator would do with a load this one has sent. */
  const correct = (loadId: string, quantity: number) =>
    arrive(operation(crypto.randomUUID(), 'stock.movement', 'operator', Date.now(), { product_id: 1, kind: 'correction', quantity, corrects: loadId }))
  /** As the admin would do, counting the pieces. */
  const adjust = (productId: number, quantity: number, sequence = 1) =>
    arrive(operation(adjustmentId(productId, sequence), 'stock.adjustment', 'admin', Date.now(), { product_id: productId, quantity, sequence }))
  /** Another device takes the place of this one. */
  const replace = (rival: Partial<Rival> = {}) => {
    Object.assign(kitchen, { generation: kitchen.generation + 1, rival: { since_ago: 0, seen_ago: 0, queued: 0, ...rival } })
    hurry()
  }
  const describeSeat = (role: string) => ({ role, active: !kitchen.rival, generation: kitchen.generation, ...kitchen.rival })
  const receive = (id: string) => arrive(operation(crypto.randomUUID(), 'order.received', 'operator', now, { order_id: id }))
  /** Up to where the other device has saved: what there was at the last answer, unless it is away or `lost`. */
  let [reached, before] = [0, 0]
  /** `lost`: the other device asks, but the answers do not get there. */
  const kitchen = { lost: false, offline: false, silent: false, refuse: false, operatorSeenAgo: 1000 as number | null, cashierSeenAgo: 1000 as number | null, generation: 0, rival: null as Rival | null, awaited: [] as object[], replace, adjust, receive, sent: [] as { id: string; type: string; data: Record<string, unknown> }[], status, cancel, changeEvening, create, load, mark, correct, reprice }
  await page.route('**/api/sync', (route) => {
    if (kitchen.offline) return route.abort()
    // The app gives up by itself.
    if (kitchen.silent) return
    const { cursor, operations = [], seat } = route.request().postDataJSON()
    kitchen.sent.push(...operations)
    const ids: string[] = operations.map(({ id }: { id: string }) => id)
    const answers = kitchen.refuse ? { accepted: [], refused: ids.map((id) => ({ id, reason: 'malformed' })) } : { accepted: ids, refused: [] }
    const news = entries.slice(cursor, cursor + pageSize)
    const next = cursor + news.length
    const isThere = ((role === 'operator' ? kitchen.cashierSeenAgo : kitchen.operatorSeenAgo) ?? Infinity) < 15_000
    if (isThere && !kitchen.lost) reached = before
    before = entries.length
    return route.fulfill({ json: { ...answers, operator_cursor: reached, cashier_cursor: reached, entries: news, cursor: next, more: next < entries.length, operator_seen_ago: kitchen.operatorSeenAgo, cashier_seen_ago: kitchen.cashierSeenAgo, awaited: kitchen.awaited, seat: describeSeat(seat.role) } })
  })
  await page.route('**/api/takeover', (route) => {
    if (kitchen.offline) return route.abort()
    Object.assign(kitchen, { generation: kitchen.generation + 1, rival: null })
    return route.fulfill({ json: { seat: describeSeat(route.request().postDataJSON().role) } })
  })
  await loginAsDevice(page, role)
  return new Proxy(kitchen, {
    set(target, name, value) {
      hurry()
      return Reflect.set(target, name, value)
    },
  })
}

type Sent = Awaited<ReturnType<typeof openKitchen>>['sent'][number]
/**
 * What the device has sent, each operation once: one whose answer was lost goes again, rightly, as it was. The same id with another
 * content would still be there twice.
 */
export const made = ({ sent }: { sent: Sent[] }) => [...new Map(sent.map((operation) => [JSON.stringify(operation), operation])).values()]
