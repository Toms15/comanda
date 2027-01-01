import type { Order } from './merge'

/**
 * An order is open until it is delivered or cancelled, in whatever evening: somebody has paid and is still waiting.
 * The server says the same of duplicate numbers (`isOpen` in `OperationIntake`).
 */
export const isOpen = ({ status, cancellation }: Order) => status !== 'delivered' && cancellation === null

/** How many pieces of a product have been sold and not delivered yet: out of the stock, and maybe still there when it is counted. */
export const undelivered = (orders: Order[], productId: number) =>
  orders.filter(isOpen).flatMap(({ lines }) => lines).reduce((sum, line) => sum + (line.productId === productId ? line.quantity : 0), 0)

/** The open orders of a customer called the same: capitals, accents and extra spaces make no difference when calling a name. */
export function sameNameOrders(orders: Order[], customer: string): Order[] {
  const name = spoken(customer)
  return name ? orders.filter((order) => isOpen(order) && spoken(order.customer) === name) : []
}

/** Who already has this number: the open orders, whose customers are waiting, or else the last one that is over. */
export function ownersOf(orders: Order[], number: number): Order[] {
  const same = orders.filter((order) => order.number === number)
  const open = same.filter(isOpen)
  return open.length > 0 ? open : same.slice(-1)
}

/** As it sounds when it is called. */
export const spoken = (name: string) => name.normalize('NFD').replace(/\p{M}/gu, '').replace(/\s+/g, ' ').trim().toLowerCase()
