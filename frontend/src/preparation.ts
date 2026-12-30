import type { Order } from './merge'
import { ORDER_STATUSES, type OrderStatus } from './operations'

/** Undefined after the last one. */
export const nextStatus = (status: OrderStatus): OrderStatus | undefined => ORDER_STATUSES[ORDER_STATUSES.indexOf(status) + 1]
/** Undefined before the first one. */
export const previousStatus = (status: OrderStatus): OrderStatus | undefined => ORDER_STATUSES[ORDER_STATUSES.indexOf(status) - 1]

export type ToPrepare = { productId: number; name: string; quantity: number }

/** How many of each product are still to be made: those of the open orders that are new or being prepared. A ready order has its own. */
export function toPrepare(orders: Order[]): ToPrepare[] {
  const products = new Map<number, ToPrepare>()
  // Oldest first: a renamed product ends up with its latest name.
  for (const { status, cancellation, lines } of orders) {
    if (cancellation || (status !== 'new' && status !== 'preparing')) continue
    for (const { productId, name, quantity } of lines) {
      products.set(productId, { productId, name, quantity: (products.get(productId)?.quantity ?? 0) + quantity })
    }
  }
  // By name and not by quantity, so each one keeps its place while the numbers change.
  return [...products.values()].sort((a, b) => a.name.localeCompare(b.name, 'it') || a.productId - b.productId)
}

const MINUTE = 60_000
/** An order can take hours to arrive, if the cashier is offline. Beyond this, it is rather a wrong clock. */
const LONGEST_JOURNEY = 180 * MINUTE

/** `text` is short, so an order keeps its height as time goes by. `spoken` is for screen readers. */
export type Time = { text: string; spoken: string }

/**
 * How long the customer has been waiting. The time of the cashier's device counts only if it fits with when this order
 * was received: with a clock that is wrong, it is better to count from then.
 */
export function waitingTime({ confirmedAt, receivedAt }: Pick<Order, 'confirmedAt' | 'receivedAt'>, now: number): Time {
  const journey = receivedAt === null ? 0 : receivedAt - confirmedAt
  const since = receivedAt !== null && (journey < 0 || journey > LONGEST_JOURNEY) ? receivedAt : confirmedAt
  const total = Math.floor((now - since) / MINUTE)
  if (total < 1) return { text: '< 1 min', spoken: 'meno di 1 minuto' }
  if (total >= 600) return { text: '> 10 h', spoken: 'oltre 10 ore' }
  const [hours, minutes] = [Math.floor(total / 60), total % 60]
  const spokenMinutes = minutes === 1 ? '1 minuto' : `${minutes} minuti`
  if (hours === 0) return { text: `${minutes} min`, spoken: spokenMinutes }
  const spokenHours = hours === 1 ? '1 ora' : `${hours} ore`
  return { text: `${hours} h ${String(minutes).padStart(2, '0')}`, spoken: minutes === 0 ? spokenHours : `${spokenHours} e ${spokenMinutes}` }
}
