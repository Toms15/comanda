import * as z from 'zod/mini'
import type { Role } from './session'
import { nameUuid } from './uuid'

// The same rules as backend/app/Sync/Operation.php, both tested on shared/malformed-operations.json.
export const MAX_NUMBER = 999_999
export const MAX_CUSTOMER_LENGTH = 40
export const MAX_NOTE_LENGTH = 140
export const MAX_REASON_LENGTH = 140
/** Of one line of an order, or of one load. */
export const MAX_QUANTITY = 999
/** The pieces of a product that can be counted. */
export const MAX_COUNTED = 99_999
const MAX_ADJUSTMENT = 999_999
const MAX_SEQUENCE = 1_000_000

/** Where the operator has got to with an order, one step after the other. */
export const ORDER_STATUSES = ['new', 'preparing', 'ready', 'delivered'] as const
export type OrderStatus = (typeof ORDER_STATUSES)[number]

/** What the operator says about a product, whatever its stock is. While it is being remade, what there is can still be sold. */
export const PRODUCT_STATUSES = ['available', 'reworking', 'sold_out'] as const
export type ProductStatus = (typeof PRODUCT_STATUSES)[number]

/** What became of the money of a cancelled order: given back to the customer, or still in the drawer. Only the second counts in the takings. */
export const OUTCOMES = ['refunded', 'kept'] as const
export type Money = (typeof OUTCOMES)[number]

const uuid = z.string().check(z.regex(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/))
const integer = (min: number, max: number) => z.int().check(z.minimum(min), z.maximum(max))
const slip = integer(1, MAX_NUMBER)
const productId = integer(1, Number.MAX_SAFE_INTEGER)
const quantity = integer(1, MAX_QUANTITY)
const sequence = integer(1, MAX_SEQUENCE)
/** Counted in characters, as the server does, and not in UTF-16 units. */
const text = (max: number) => z.string().check(z.refine((value) => /[^ \t\n\r\0\x0B]/.test(value) && [...value].length <= max))

/** The last moment `Date` can show: no clock goes further. */
const time = integer(0, 8_640_000_000_000_000)
/** `generation` is that of the seat of the device that made it. Left out when it is 0, as in the operations made before the seats. */
const base = { id: uuid, device: uuid, at: time, generation: z.optional(sequence) }
const cashier = z.literal('cashier')
const operator = z.literal('operator')

/** What the cashier calls an order by. */
export const slipSchema = z.object({ number: slip, customer: text(MAX_CUSTOMER_LENGTH) })

/** Its id is the id of the evening. */
const eveningOpen = z.object({
  ...base,
  type: z.literal('evening.open'),
  author: cashier,
  data: z.object({ first_number: slip }),
})

/** Closings and reopenings of an evening share one sequence: the highest counts. */
const eveningChange = z.object({ evening_id: uuid, sequence })
const eveningClose = z.object({ ...base, type: z.literal('evening.close'), author: cashier, data: eveningChange })
const eveningReopen = z.object({ ...base, type: z.literal('evening.reopen'), author: cashier, data: eveningChange })

/** Its id is the id of the order. */
const orderCreate = z.object({
  ...base,
  type: z.literal('order.create'),
  author: cashier,
  data: z.object({
    evening_id: uuid,
    number: slip,
    customer: text(MAX_CUSTOMER_LENGTH),
    /** Left out when there is none, as in the orders made before notes existed. */
    note: z.optional(text(MAX_NOTE_LENGTH)),
    lines: z
      .array(
        z.object({
          product_id: productId,
          name: text(40),
          price_cents: integer(0, 99_999),
          quantity,
        }),
      )
      .check(z.minLength(1), z.maxLength(100)),
  }),
})

/**
 * An order can only be cancelled once, and closed once: two devices doing it give the same id, and everybody ends up with the
 * version the server has kept.
 */
export const cancelId = (orderId: string) => nameUuid(orderId, 'cancel')
export const resolveId = (orderId: string) => nameUuid(orderId, 'resolve')

/** Checked even when the id of the order is not one. */
const named = (id: string, orderId: string, idOf: (orderId: string) => string) => uuid.safeParse(orderId).success && id === idOf(orderId)

const orderCancel = z
  .object({
    ...base,
    type: z.literal('order.cancel'),
    author: cashier,
    data: z.object({
      order_id: uuid,
      /** Whether its products go back to stock. */
      restock: z.boolean(),
      /** Left out when there is none. It may hold personal data. */
      reason: z.optional(text(MAX_REASON_LENGTH)),
      /** Only for an order known to have been delivered, whose products never go back. */
      money: z.optional(z.enum(OUTCOMES)),
    }),
  })
  .check(z.refine(({ id, data }) => named(id, data.order_id, cancelId) && !(data.restock && data.money)))

/** What became of the money of a cancelled order that turned out to have been delivered. */
const orderResolve = z
  .object({
    ...base,
    type: z.literal('order.resolve'),
    author: cashier,
    data: z.object({ order_id: uuid, money: z.enum(OUTCOMES) }),
  })
  .check(z.refine(({ id, data }) => named(id, data.order_id, resolveId)))

const orderReceived = z.object({
  ...base,
  type: z.literal('order.received'),
  author: operator,
  data: z.object({ order_id: uuid }),
})

/** The highest sequence of an order counts: going back is one more, never the removal of the last. */
const orderStatus = z.object({
  ...base,
  type: z.literal('order.status'),
  author: operator,
  data: z.object({ order_id: uuid, status: z.enum(ORDER_STATUSES), sequence }),
})

/**
 * A load also puts the product back on sale, so it has a place in the sequence of its states. A correction takes away some of
 * the pieces of a load, and leaves the state as it is.
 */
const stockMovement = z.object({
  ...base,
  type: z.literal('stock.movement'),
  author: operator,
  data: z.discriminatedUnion('kind', [
    z.object({ product_id: productId, kind: z.literal('load'), quantity, sequence }),
    z.object({ product_id: productId, kind: z.literal('correction'), quantity: integer(-MAX_QUANTITY, -1), corrects: uuid }),
  ]),
})

/** The same as in backend/app/Sync/Operation.php. */
const ADJUSTMENTS = 'c0a1e7d0-5f1b-4c7e-9a52-3b7f1d8e6a90'
/**
 * The n-th count of a product has one id, whoever makes it: two that come after the same one have both taken the same
 * difference into account, so only one may count. The server keeps the first it gets.
 */
export const adjustmentId = (productId: number, sequence: number) => nameUuid(ADJUSTMENTS, `adjustment:${productId}:${sequence}`)

/**
 * The difference between the pieces counted and the stock known, never the pieces themselves: what arrives later still adds up.
 * Apart from the other movements, because the previous apps already know those and would refuse the whole page.
 */
const stockAdjustment = z
  .object({
    ...base,
    type: z.literal('stock.adjustment'),
    author: z.enum(['operator', 'admin']),
    data: z.object({
      product_id: productId,
      quantity: integer(-MAX_ADJUSTMENT, MAX_ADJUSTMENT).check(z.refine((difference) => difference !== 0)),
      sequence,
    }),
  })
  .check(z.refine(({ id, data }) => id === adjustmentId(data.product_id, data.sequence)))

/** The highest sequence of a product counts, among its states and its loads. */
const productStatus = z.object({
  ...base,
  type: z.literal('product.status'),
  author: operator,
  data: z.object({
    product_id: productId,
    status: z.enum(PRODUCT_STATUSES),
    sequence,
    /** How many are being made. Left out when nobody knows. */
    expected: z.optional(quantity),
  }),
})

const operations = [eveningOpen, eveningClose, eveningReopen, orderCreate, orderCancel, orderResolve, orderReceived, orderStatus, stockMovement, stockAdjustment, productStatus] as const

/** Something the cashier or the operator has done, exactly as it is saved, queued and sent. It never changes. */
export const operation = z.discriminatedUnion('type', operations)
/** What this version understands. The server leaves out the rest, which would make the whole page invalid. */
export const OPERATION_TYPES = operations.map(({ shape }) => shape.type.def.values[0]!)

export type EveningOpen = z.infer<typeof eveningOpen>
export type EveningChange = z.infer<typeof eveningClose> | z.infer<typeof eveningReopen>
export type OrderCreate = z.infer<typeof orderCreate>
export type OrderCancel = z.infer<typeof orderCancel>
export type OrderResolve = z.infer<typeof orderResolve>
export type OrderReceived = z.infer<typeof orderReceived>
export type OrderStatusChange = z.infer<typeof orderStatus>
export type StockMovement = z.infer<typeof stockMovement>
export type StockAdjustment = z.infer<typeof stockAdjustment>
export type ProductStatusChange = z.infer<typeof productStatus>
export type Operation = z.infer<typeof operation>

/**
 * As it waits in the queue and is sent. `via` is beside the operation, which stays as its author wrote it: it was read from a QR on
 * the screen of the other device, and is sent for whoever made it.
 */
export type Queued = Operation & { via?: 'qr' }
/** The role that has to send it: what has been read from a QR belongs to who has read it, which is always the other one. */
export const senderOf = ({ author, via }: Pick<Queued, 'author' | 'via'>): Role => (via !== 'qr' ? author : author === 'cashier' ? 'operator' : 'cashier')
/** What a server has to understand to accept it, as it says in `types`: one may know the orders, and not those read from a QR. */
export const kindOf = ({ type, via }: Pick<Queued, 'type' | 'via'>) => (via ? `${type}:${via}` : type)
