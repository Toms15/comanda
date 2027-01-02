import type { Line } from './cart'
import type { Slip } from './exchange-qr'
import type {
  EveningChange, EveningOpen, Money, Operation, OrderCancel, OrderCreate, OrderReceived, OrderResolve, OrderStatus, OrderStatusChange, ProductStatusChange, StockAdjustment, StockMovement,
} from './operations'

// A record is what is known so far about one evening, order or product: each operation fills in its own part. So nothing
// depends on the order of arrival, and what arrives before the thing it refers to simply waits in its record.
// The server does the same in backend/app/Sync/OperationIntake.php: both are tested on shared/merge-cases.json.

/** Without `open` it is provisional: known only from its orders. */
export type EveningRecord = {
  id: string
  open?: EveningOpen
  /** Every closing and reopening, and not only the one that counts: if the server loses them, all are sent again. */
  changes?: EveningChange[]
}
/** Without `create` the order itself has not arrived yet. */
export type OrderRecord = {
  id: string
  create?: OrderCreate
  received?: OrderReceived
  /** The one that counts. Without it the order is new. */
  status?: OrderStatusChange
  cancel?: OrderCancel
  /** Counts only once the cancellation is here too. */
  resolve?: OrderResolve
  /** The operator has said on this device to have seen that it is cancelled. */
  cancelSeen?: true
  /** Set on the operator's device while the order is new to them. */
  arrival?: Arrival
  /** The operator has read it on this device from the cashier's screen: if the server loses it, it is sent again from here too. */
  scanned?: true
  /** The same of its cancellation. */
  cancelScanned?: true
  /** As the QR of its cancellation calls it, until the order itself arrives. It holds the name of the customer. */
  slip?: Slip
  /** The cashier has shown its QR on this device. Nobody knows whether it was read. */
  qrShown?: true
  /** The same of the QR of its cancellation. */
  cancelQrShown?: true
  /** On the cashier's device: the operator may not have received the cancellation yet. */
  cancelToPass?: true
}
/** An order the operator has not seen yet: still to be signalled, or already. */
export type Arrival = 'untold' | 'told'
/** The last word of the operator on a product: a state, or a load, which puts it back on sale. Without it, it is available. */
export type ProductRecord = {
  id: number
  last?: ProductStatusChange | StockMovement
  /** The cashier has read `last` on this device from the operator's screen, as `scanned` of an order. */
  scanned?: true
}
export type Records = { evening?: EveningRecord; order?: OrderRecord; product?: ProductRecord; movement?: StockMovement | StockAdjustment }

/** Apart from the preparation, which goes on being what the operator says. It is never undone. */
export type Cancellation = {
  /** By the clock of the cashier's device. */
  at: number
  reason: string | null
  restock: boolean
  /** Null until the cashier says what became of it: needed only if the order has been delivered. */
  money: Money | null
  /** By the operator, on this device. */
  seen: boolean
}

export type Order = {
  id: string
  eveningId: string
  number: number
  customer: string
  note: string | null
  lines: Line[]
  /** By the clock of the cashier's device. */
  confirmedAt: number
  /** By the clock of the operator's device, or null until the operator has it. */
  receivedAt: number | null
  status: OrderStatus
  /** By the clock of the operator's device, or null if nothing has been done yet. */
  statusAt: number | null
  /** Null unless it has been cancelled. */
  cancellation: Cancellation | null
  /** Null unless it is new to the operator of this device. */
  arrival: Arrival | null
}

/** The ids of the records an operation is about. */
export function subjects(operation: Operation): { evening?: string; order?: string; product?: number; movement?: string } {
  switch (operation.type) {
    case 'evening.open':
      return { evening: operation.id }
    case 'evening.close':
    case 'evening.reopen':
      return { evening: operation.data.evening_id }
    case 'order.create':
      return { evening: operation.data.evening_id, order: operation.id }
    case 'order.cancel':
    case 'order.resolve':
    case 'order.received':
    case 'order.status':
      return { order: operation.data.order_id }
    case 'stock.movement':
      return { product: operation.data.product_id, movement: operation.id }
    case 'stock.adjustment':
      return { movement: operation.id }
    case 'product.status':
      return { product: operation.data.product_id }
  }
}

/**
 * The records after an operation, given what was known about its subjects. The server keeps one version of each
 * operation: if this device holds another one, the server's takes its place, so everybody ends up with the same.
 */
export function merge(operation: Operation, known: Records, fromServer: boolean): Records {
  switch (operation.type) {
    case 'evening.open': {
      const open = fromServer ? operation : (known.evening?.open ?? operation)
      return { evening: { ...known.evening, id: operation.id, open } }
    }
    case 'evening.close':
    case 'evening.reopen': {
      const id = operation.data.evening_id
      const changes = known.evening?.changes ?? []
      const same = changes.find((change) => change.id === operation.id)
      const change = fromServer ? operation : (same ?? operation)
      return { evening: { ...known.evening, id, changes: [...changes.filter((other) => other !== same), change] } }
    }
    case 'order.create': {
      const create = fromServer ? operation : (known.order?.create ?? operation)
      return {
        evening: known.evening ?? { id: operation.data.evening_id },
        order: { ...known.order, id: operation.id, create },
      }
    }
    case 'order.cancel': {
      const id = operation.data.order_id
      return { order: { ...known.order, id, cancel: fromServer ? operation : (known.order?.cancel ?? operation) } }
    }
    case 'order.resolve': {
      const id = operation.data.order_id
      return { order: { ...known.order, id, resolve: fromServer ? operation : (known.order?.resolve ?? operation) } }
    }
    case 'order.received': {
      const id = operation.data.order_id
      return { order: { ...known.order, id, received: earliest(known.order?.received, operation) } }
    }
    case 'order.status': {
      const id = operation.data.order_id
      return { order: { ...known.order, id, status: highest(known.order?.status, operation) } }
    }
    case 'stock.movement': {
      const movement = fromServer ? operation : ((known.movement as StockMovement | undefined) ?? operation)
      if (movement.data.kind === 'correction') return { movement }
      const id = operation.data.product_id
      return { movement, product: { id, last: highest(known.product?.last, movement) } }
    }
    // The state of the product is up to the operator, whatever has been counted.
    case 'stock.adjustment':
      return { movement: fromServer ? operation : (known.movement ?? operation) }
    case 'product.status': {
      const id = operation.data.product_id
      return { product: { id, last: highest(known.product?.last, operation) } }
    }
  }
}

/** The operator may confirm an order more than once: the first time counts. */
function earliest(known: OrderReceived | undefined, other: OrderReceived): OrderReceived {
  if (!known) return other
  return other.at < known.at || (other.at === known.at && other.id < known.id) ? other : known
}

/**
 * What the latest device says counts, and then the highest sequence. Two devices of the same generation may use the same one: then the
 * later by their clocks, then the higher id. Any rule would do, as long as everybody follows the same one.
 */
function highest<T extends EveningChange | OrderStatusChange | ProductStatusChange | StockMovement>(known: T | undefined, other: T): T {
  // The same one: what comes now is the version of the server, which if older has dropped the generation.
  if (!known || known.id === other.id) return other
  const difference = generationOf(other) - generationOf(known) || sequenceOf(other) - sequenceOf(known) || other.at - known.at
  return difference > 0 || (difference === 0 && other.id >= known.id) ? other : known
}

/** Without one it was made before any takeover. */
const generationOf = ({ generation = 0 }: Operation) => generation

/** The place of a state or of a load among those of its evening, order or product: the next one takes the following. Corrections have none. */
export const sequenceOf = (operation: EveningChange | OrderStatusChange | ProductStatusChange | StockMovement | undefined): number =>
  operation && 'sequence' in operation.data ? operation.data.sequence : 0

/** The operations a record is made of. */
export const operationsOf = ({ evening, order, product, movement }: Records): Operation[] =>
  [evening?.open, ...(evening?.changes ?? []), order?.create, order?.cancel, order?.resolve, order?.received, order?.status, movement, product?.last].filter((operation) => operation !== undefined)

/** An older version of the app keeps the mark, but does not take it away from an order it works on. */
export const arrivalIn = ({ arrival, status, cancel }: OrderRecord): Arrival | null => (status || cancel ? null : (arrival ?? null))

/** Oldest first. */
export function toOrders(records: OrderRecord[]): Order[] {
  return records
    .flatMap((record) => {
      const { id, create, received, status, cancel, resolve, cancelSeen = false } = record
      if (!create) return []
      const { evening_id: eveningId, number, customer, note = null, lines } = create.data
      return {
        id,
        eveningId,
        number,
        customer,
        note,
        lines: lines.map((line) => ({
          productId: line.product_id,
          name: line.name,
          priceCents: line.price_cents,
          quantity: line.quantity,
        })),
        confirmedAt: create.at,
        receivedAt: received?.at ?? null,
        status: status?.data.status ?? 'new',
        statusAt: status?.at ?? null,
        cancellation: cancel
          ? {
              at: cancel.at,
              reason: cancel.data.reason ?? null,
              restock: cancel.data.restock,
              // The later word counts.
              money: resolve?.data.money ?? cancel.data.money ?? null,
              seen: cancelSeen,
            }
          : null,
        arrival: arrivalIn(record),
      }
    })
    .sort((a, b) => a.confirmedAt - b.confirmedAt || a.number - b.number || (a.id < b.id ? -1 : 1))
}

/** The closing or reopening that counts. Without any, the evening is open. */
export const lastChange = ({ changes = [] }: EveningRecord) =>
  changes.reduce<EveningChange | undefined>((last, change) => highest(last, change), undefined)
const isClosed = (record: EveningRecord) => lastChange(record)?.type === 'evening.close'

/** Also those known only from their orders, whose opening has still to arrive: as on the server. */
export const allClosed = (records: EveningRecord[]) => records.every(isClosed)

/** Neither closed nor opened, as far as is known here: only its orders have arrived, read from a QR. */
export const isMissing = (record: EveningRecord) => !record.open && !isClosed(record)

/**
 * The one in progress: among those still open, the one opened last. There may be two, if two devices could not talk to each
 * other: closing one brings the other back, with its orders and its numbers.
 */
export const currentEvening = (records: EveningRecord[]) => lastEvening(records.filter((record) => !isClosed(record)))

/** The one opened last, even if closed. */
export function lastEvening(records: EveningRecord[]): EveningOpen | null {
  const opened = records.flatMap(({ open }) => open ?? [])
  return opened.reduce<EveningOpen | null>(
    (last, open) => (last && (last.at > open.at || (last.at === open.at && last.id > open.id)) ? last : open),
    null,
  )
}
