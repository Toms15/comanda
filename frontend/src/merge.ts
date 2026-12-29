import type { Line } from './cart'
import type {
  EveningOpen, Operation, OrderCreate, OrderReceived, OrderStatus, OrderStatusChange, ProductStatusChange, StockMovement,
} from './operations'

// A record is what is known so far about one evening, order or product: each operation fills in its own part. So nothing
// depends on the order of arrival, and what arrives before the thing it refers to simply waits in its record.
// The server does the same in backend/app/Sync/OperationIntake.php: both are tested on shared/merge-cases.json.

/** Without `open` it is provisional: known only from its orders. */
export type EveningRecord = { id: string; open?: EveningOpen }
/** Without `create` the order itself has not arrived yet. */
export type OrderRecord = {
  id: string
  create?: OrderCreate
  received?: OrderReceived
  /** The one that counts. Without it the order is new. */
  status?: OrderStatusChange
}
/** The last word of the operator on a product: a state, or a load, which puts it back on sale. Without it, it is available. */
export type ProductRecord = { id: number; last?: ProductStatusChange | StockMovement }
export type Records = { evening?: EveningRecord; order?: OrderRecord; product?: ProductRecord; movement?: StockMovement }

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
}

/** The ids of the records an operation is about. */
export function subjects(operation: Operation): { evening?: string; order?: string; product?: number; movement?: string } {
  switch (operation.type) {
    case 'evening.open':
      return { evening: operation.id }
    case 'order.create':
      return { evening: operation.data.evening_id, order: operation.id }
    case 'order.received':
    case 'order.status':
      return { order: operation.data.order_id }
    case 'stock.movement':
      return { product: operation.data.product_id, movement: operation.id }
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
    case 'order.create': {
      const create = fromServer ? operation : (known.order?.create ?? operation)
      return {
        evening: known.evening ?? { id: operation.data.evening_id },
        order: { ...known.order, id: operation.id, create },
      }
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
      const movement = fromServer ? operation : (known.movement ?? operation)
      if (movement.data.kind === 'correction') return { movement }
      const id = operation.data.product_id
      return { movement, product: { id, last: highest(known.product?.last, movement) } }
    }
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
 * The highest sequence counts. Two devices of the operator may use the same one: then the later by their clocks, then the
 * higher id. Any rule would do, as long as everybody follows the same one.
 */
function highest<T extends OrderStatusChange | ProductStatusChange | StockMovement>(known: T | undefined, other: T): T {
  if (!known) return other
  const difference = sequenceOf(other) - sequenceOf(known) || other.at - known.at
  return difference > 0 || (difference === 0 && other.id >= known.id) ? other : known
}

/** The place of a state or of a load among those of its order or product: the next one takes the following. Corrections have none. */
export const sequenceOf = (operation: OrderStatusChange | ProductStatusChange | StockMovement | undefined): number =>
  operation && 'sequence' in operation.data ? operation.data.sequence : 0

/** The operations a record is made of. */
export const operationsOf = ({ evening, order, product, movement }: Records): Operation[] =>
  [evening?.open, order?.create, order?.received, order?.status, movement, product?.last].filter((operation) => operation !== undefined)

/** Oldest first. */
export function toOrders(records: OrderRecord[]): Order[] {
  return records
    .flatMap(({ id, create, received, status }) => {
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
      }
    })
    .sort((a, b) => a.confirmedAt - b.confirmedAt || a.number - b.number || (a.id < b.id ? -1 : 1))
}

/** The one opened last. */
export function currentEvening(records: EveningRecord[]): EveningOpen | null {
  const opened = records.flatMap(({ open }) => open ?? [])
  return opened.reduce<EveningOpen | null>(
    (last, open) => (last && (last.at > open.at || (last.at === open.at && last.id > open.id)) ? last : open),
    null,
  )
}
