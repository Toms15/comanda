import type { Order } from './merge'

/**
 * An order is open until it is delivered or cancelled. Nothing says so yet: until #11 and #16 every order of the evening
 * in progress counts as open. This is the only place to change then.
 */
export const isOpen = (order: Order, eveningId: string) => order.eveningId === eveningId

/** The open orders of a customer called the same: capitals, accents and extra spaces make no difference when calling a name. */
export function sameNameOrders(orders: Order[], eveningId: string, customer: string): Order[] {
  const name = spoken(customer)
  return name ? orders.filter((order) => isOpen(order, eveningId) && spoken(order.customer) === name) : []
}

const spoken = (name: string) => name.normalize('NFD').replace(/\p{M}/gu, '').replace(/\s+/g, ' ').trim().toLowerCase()
