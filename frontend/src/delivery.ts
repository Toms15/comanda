import type { Order } from './merge'

/** How far an order has got on its way to the operator. It has nothing to do with its preparation. */
export type Delivery = 'queued' | 'refused' | 'server' | 'received'
export type TrackedOrder = Order & { delivery: Delivery }

/** What this device knows of the operation that made the order. `doubtful`: the server may have lost what it had. */
export type Sending = { queued: boolean; refused: boolean; doubtful: boolean }

/**
 * Only facts: the operator has the order if their device said so, or if it gave the order a state. That stays true whatever
 * happens to the server. The server has it if it answered so, and nothing has cast doubt on it since.
 */
export function deliveryOf({ receivedAt, statusAt }: Pick<Order, 'receivedAt' | 'statusAt'>, { queued, refused, doubtful }: Sending): Delivery {
  if (receivedAt !== null || statusAt !== null) return 'received'
  if (refused) return 'refused'
  return queued || doubtful ? 'queued' : 'server'
}
