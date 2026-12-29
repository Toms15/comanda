import type { Order } from './merge'

/**
 * An order is open until it is delivered or cancelled, in whatever evening: somebody has paid and is still waiting.
 * Cancelling (#16) is to be added here, and in the duplicate numbers of the server (`flagSameNumber`).
 */
export const isOpen = ({ status }: Order) => status !== 'delivered'

/** The open orders of a customer called the same: capitals, accents and extra spaces make no difference when calling a name. */
export function sameNameOrders(orders: Order[], customer: string): Order[] {
  const name = spoken(customer)
  return name ? orders.filter((order) => isOpen(order) && spoken(order.customer) === name) : []
}

const spoken = (name: string) => name.normalize('NFD').replace(/\p{M}/gu, '').replace(/\s+/g, ' ').trim().toLowerCase()
