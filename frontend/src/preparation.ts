import type { Order } from './merge'
import { ORDER_STATUSES, type OrderStatus } from './operations'

/** Undefined after the last one. */
export const nextStatus = (status: OrderStatus): OrderStatus | undefined => ORDER_STATUSES[ORDER_STATUSES.indexOf(status) + 1]
/** Undefined before the first one. */
export const previousStatus = (status: OrderStatus): OrderStatus | undefined => ORDER_STATUSES[ORDER_STATUSES.indexOf(status) - 1]

export type ToPrepare = { productId: number; name: string; quantity: number }

/** How many of each product are still to be made: those of the orders that are new or being prepared. A ready order has its own. */
export function toPrepare(orders: Order[]): ToPrepare[] {
  const products = new Map<number, ToPrepare>()
  // Oldest first: a renamed product ends up with its latest name.
  for (const { status, lines } of orders) {
    if (status !== 'new' && status !== 'preparing') continue
    for (const { productId, name, quantity } of lines) {
      products.set(productId, { productId, name, quantity: (products.get(productId)?.quantity ?? 0) + quantity })
    }
  }
  // By name and not by quantity, so each one keeps its place while the numbers change.
  return [...products.values()].sort((a, b) => a.name.localeCompare(b.name, 'it') || a.productId - b.productId)
}

const MINUTE = 60_000
/** An order can take a while to arrive, if the cashier is offline. Beyond this, it is rather a wrong clock. */
const LONGEST_JOURNEY = 60 * MINUTE

/**
 * How long the customer has been waiting. The time of the cashier's device counts only if it fits with when this order
 * was received: with a clock that is wrong, it is better to count from then.
 */
export function waitingText({ confirmedAt, receivedAt }: Pick<Order, 'confirmedAt' | 'receivedAt'>, now: number): string {
  const journey = receivedAt === null ? 0 : receivedAt - confirmedAt
  const since = receivedAt !== null && (journey < 0 || journey > LONGEST_JOURNEY) ? receivedAt : confirmedAt
  const minutes = Math.floor((now - since) / MINUTE)
  if (minutes < 1) return 'meno di 1 min'
  if (minutes < 60) return `${minutes} min`
  if (minutes < 600) return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')} min`
  return 'oltre 10 ore'
}
