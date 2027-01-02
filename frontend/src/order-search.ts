import { isToVerify } from './cancellation'
import { isOpen, spoken } from './open-orders'
import type { Order } from './merge'

/**
 * The orders the cashier may look for: those of the evening, and those of the others that still need something, or whose evening
 * was never opened as far as is known here: they would be nowhere else.
 */
export const ofEvening = <T extends Order & { unopened?: boolean }>(orders: T[], eveningId: string | undefined): T[] =>
  orders.filter((order) => order.eveningId === eveningId || isOpen(order) || isToVerify(order) || order.unopened)

/**
 * Open first, from the oldest: they are the next to be delivered. Then the delivered ones, from the last. The cancelled ones
 * are apart, whatever their state: first those to verify, then from the last.
 */
export function byUrgency<T extends Order>(orders: T[]): { open: T[]; delivered: T[]; cancelled: T[] } {
  return {
    open: orders.filter(isOpen).sort((a, b) => a.confirmedAt - b.confirmedAt),
    delivered: orders.filter((order) => !isOpen(order) && !order.cancellation).sort((a, b) => b.statusAt! - a.statusAt!),
    cancelled: orders
      .filter((order) => order.cancellation)
      .sort((a, b) => Number(isToVerify(b)) - Number(isToVerify(a)) || b.cancellation!.at - a.cancellation!.at),
  }
}

/**
 * By number, name or both: every word must be found, and the closest come first. So 12 is before 112. Orders equally close
 * stay in the order they had.
 */
export function findOrders<T extends Order>(orders: T[], typed: string): T[] {
  const words = plain(typed).replace(/(^| )(?:n[.°º]?|#) ?(?=\d)/g, '$1').split(' ').filter(Boolean)
  return orders
    .map((order) => ({ order, distance: Math.max(...words.map((word) => distanceOf(order, word))) }))
    .filter(({ distance }) => distance < Infinity)
    .sort((a, b) => a.distance - b.distance)
    .map(({ order }) => order)
}

/** 0 is the exact number, or the beginning of a name. */
function distanceOf({ number, customer }: Order, word: string): number {
  const name = plain(customer)
  const inName = name.startsWith(word) || name.includes(` ${word}`) ? 0 : name.includes(word) ? 1 : Infinity
  if (!/^\d+$/.test(word)) return inName
  // Slips may be printed with zeros in front.
  const digits = word.replace(/^0+(?=\d)/, '')
  const found = String(number).indexOf(digits)
  if (String(number) === digits) return 0
  return Math.min(found === 0 ? 1 : found > 0 ? 2 : Infinity, inName + 3)
}

/** Apostrophes too make no difference: the keyboard of the iPad writes curly ones. */
const plain = (text: string) => spoken(text).replace(/['’‘`´]/g, '')
