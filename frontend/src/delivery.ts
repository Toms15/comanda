import type { Order } from './merge'

/** How far an order has got on its way to the operator. It has nothing to do with its preparation. */
export type Delivery = 'queued' | 'refused' | 'server' | 'received'
/**
 * `cancelDelivery` is how far its cancellation has got, null if it is not cancelled: nobody says whether the operator has it.
 * `cancelToPass`: as far as is known here, they may not. `qrShown`: its QR, or that of its cancellation once it is cancelled, has been
 * shown, which does not mean that it was read. `unopened`: the opening of its evening has never arrived here.
 */
export type TrackedOrder = Order & { delivery: Delivery; cancelDelivery: Exclude<Delivery, 'received'> | null; cancelToPass: boolean; qrShown: boolean; unopened: boolean }

/** What this device knows of the operation that made the order. `doubtful`: the server may have lost what it had. */
export type Sending = { queued: boolean; refused: boolean; doubtful: boolean }

/**
 * Only facts: the operator has the order if their device said so, or if it gave the order a state. That stays true whatever
 * happens to the server. The server has it if it answered so, and nothing has cast doubt on it since.
 */
export function deliveryOf({ receivedAt, statusAt }: Pick<Order, 'receivedAt' | 'statusAt'>, { queued, refused, doubtful }: Sending): Delivery {
  return receivedAt !== null || statusAt !== null ? 'received' : sendingOf({ queued, refused, doubtful })
}

/** How far any operation of this device has got. */
export function sendingOf({ queued, refused, doubtful }: Sending): Exclude<Delivery, 'received'> {
  if (refused) return 'refused'
  return queued || doubtful ? 'queued' : 'server'
}
