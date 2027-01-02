import { Dexie, type DexieOptions, type EntityTable, type Table } from 'dexie'
import { isToVerify, type CancelChoice } from './cancellation'
import type { Line } from './cart'
import { sameUnfinished, type Unfinished } from './closing'
import { isCounted, type Counting, type CountOutcome } from './counting'
import {
  allClosed, arrivalIn, currentEvening, isMissing, lastChange, lastEvening, merge, operationsOf, sequenceOf, subjects, toOrders, type EveningRecord, type Order, type OrderRecord, type ProductRecord,
} from './merge'
import type { Slip, StockOperation } from './exchange-qr'
import { deliveryOf, sendingOf, type Delivery, type TrackedOrder } from './delivery'
import { nextNumber } from './numbering'
import { isOpen, undelivered } from './open-orders'
import { isLimited, onSale, type Category, type CategoryOnSale, type Product } from './on-sale'
import {
  adjustmentId, cancelId, kindOf, MAX_CUSTOMER_LENGTH, MAX_NOTE_LENGTH, MAX_REASON_LENGTH, operation as operationSchema, resolveId, senderOf, type EveningOpen, type Money, type Operation,
  type OrderCancel, type OrderCreate, type OrderStatus, type ProductStatus, type Queued,
} from './operations'
import { canWork, describeSeat, followSeat, type Seat, type SeatAnswer, type SeatRequest, type SeatRole } from './seat'
import type { Claim, Role, User } from './session'
import { lastAdjustment, loadsOf, movementOf, movementsOf, newsOf, stateOf, sumOf, type Load, type Movement, type StockNews } from './stock'
import type { Answers, SyncPage } from './sync-page'
import { nameUuid } from './uuid'

export type SyncState = {
  /** Position in the server's log up to which this device has received everything. */
  cursor: number
  /** When everything on the server was last received, or null if it never happened. */
  syncedAt: number | null
}

/** The last slip used on this device, saved with its order. */
type Numbering = { evening: string; last: number }

/** What the operator has done last on this device: `id` is that of its operation. */
type SavedMove = { id: string; orderId: string; from: OrderStatus }
/** The last move, to say which order goes back and where. */
export type LastMove = SavedMove & { to: OrderStatus; number: number; customer: string }

/** Two copies of what is in the record, only to search by it. */
type OrderRow = OrderRecord & {
  evening?: string
  /** Set while the operator has not confirmed it yet. */
  unconfirmed?: 1
}

/** What the operator has said since the cashier last looked, or the last things seen. `at` is when they got here. */
export type NewsBatch = { at: number; items: StockNews[]; seen: boolean }

/** `known`: the server that refused it understands this type of operation, so sending it again by itself would change nothing. */
export type Refused = { id: string; reason: string; operation: Queued; known?: boolean }
/** To say on the screen which operation it is. */
export type RefusedOperation = Refused & { order?: { number: number; customer: string }; product?: string }

/** What would be left behind by signing out. */
export type Unsent = { queued: number; refused: number; doubtful: boolean }

type Database = Dexie & {
  categories: EntityTable<Category, 'id'>
  products: EntityTable<Product, 'id'>
  evenings: EntityTable<EveningRecord, 'id'>
  orders: EntityTable<OrderRow, 'id'>
  /** The movements of the stock: those made by the orders above, always as `movementsOf` says, and those of the operator. */
  movements: EntityTable<Movement, 'id'>
  /** By the id of the product, which may not have arrived yet. */
  productStates: EntityTable<ProductRecord, 'id'>
  /** Operations waiting to be sent, in the order they were made. Only the server's answer takes them out. */
  queue: Table<Queued, number>
  /** Operations the server will never accept, with the reason. */
  refused: EntityTable<Refused, 'id'>
  /** Single values, each under its own key. */
  meta: Table<unknown, string>
}

/** The evening in progress and the slip for the next order. */
export type Evening = { id: string; nextNumber: number }

/** The last evening, once closed. `nextNumber` is that of the slip after the last one used. */
export type ClosedEvening = Evening & { openedAt: number; closedAt: number; orders: number }

/** The id is chosen when the order is started, so confirming twice creates one order. The rest is what the screen shows. */
export type NewOrder = { id: string; number: number; customer: string; note: string; lines: Line[] }

/** An evening of which only the orders have arrived. `open`: those still open. */
export type MissingEvening = { id: string; orders: number; open: number }

/** `known`: it was already here, however it had arrived. */
export type Scanned = { order: Order; known: boolean }

/** `order` is null if it has not arrived here yet: then the slip is all there is to call it by. */
export type ScannedCancel = { slip: Slip; order: Order | null; known: boolean }

/** An order that is not here, known only from the QR of its cancellation. */
export type UnknownCancelled = Slip & { id: string; at: number; reason: string | null }

/** What the cashier may still not have of what the operator has said about the stock. `onServer`: those the server has already. */
export type StockToPass = { operations: StockOperation[]; onServer: string[] }

/** The data cashier and operator work on. */
export type LocalStore = {
  priceList: () => Promise<CategoryOnSale[]>
  /** Null when there is none. */
  evening: () => Promise<Evening | null>
  /** Oldest first. */
  orders: () => Promise<Order[]>
  /** The same, each with how far it has got: read together, so an order just made is never taken for one the server has. */
  trackedOrders: () => Promise<TrackedOrder[]>
  /** Of one order. Undefined if it is not here. */
  delivery: (orderId: string) => Promise<Delivery | undefined>
  /** Does nothing if there is already one open. */
  openEvening: (firstNumber: number) => Promise<void>
  /** Null while an evening is open, or if there has never been one. */
  closedEvening: () => Promise<ClosedEvening | null>
  /** What the cashier has to know before closing. */
  unfinished: (eveningId: string) => Promise<Unfinished>
  /** Saves nothing, and answers false, if the evening is no longer in progress or something is not as the cashier has seen it. */
  closeEvening: (eveningId: string, seen: Unfinished) => Promise<boolean>
  /**
   * Opened on a device that has never managed to say so, and maybe never will: nobody has it in progress, but until it is closed the
   * stock cannot be counted. Null if there is none, or while the data are being checked with the server.
   */
  missingEvening: () => Promise<MissingEvening | null>
  /** Saves nothing, and answers false, if it is not as the cashier has seen it. Whatever arrives later, it stays closed. */
  closeMissingEvening: (seen: MissingEvening) => Promise<boolean>
  /** Only the last one, and only if none is open: otherwise saves nothing, and answers false. */
  reopenEvening: (eveningId: string) => Promise<boolean>
  /**
   * If other open orders have the same number, saves nothing and answers with them, except for those the cashier has already
   * accepted. Looked for in the same transaction, so none can slip in between.
   */
  confirmOrder: (order: NewOrder, accepted?: string[]) => Promise<Order[]>
  /**
   * For good. Saves nothing, and answers false, if the order is no longer in the state the cashier saw, or is already cancelled:
   * what to say of the stock and of the money depends on it.
   */
  cancelOrder: (orderId: string, seen: OrderStatus, choice: CancelChoice) => Promise<boolean>
  /** Closes the matter of an order that was cancelled and then delivered. Saves nothing, and answers false, if there is nothing to verify. */
  resolveOrder: (orderId: string, money: Money) => Promise<boolean>
  /** Those the cashier still has to verify, of whatever evening, from the oldest. */
  toVerify: () => Promise<Order[]>
  /**
   * The operator has read this order from the cashier's screen: it is here at once, and is sent to the server before whatever
   * they do with it. It may also be cancelled, or already begun on another device: that is in the answer.
   */
  importOrder: (operation: OrderCreate) => Promise<Scanned>
  /**
   * The same of a cancellation. The order may not be here yet: it will be cancelled as soon as it arrives, and until then the operator
   * is told by what the QR calls it.
   */
  importCancel: (operation: OrderCancel, slip: Slip) => Promise<ScannedCancel>
  /** Of the orders that are not here, those whose cancellation the operator has not said to have seen. From the oldest. */
  unknownCancelled: () => Promise<UnknownCancelled[]>
  /** The cashier has read from the operator's screen what was said about the stock. Answers with what was not here yet, which is news. */
  importStock: (operations: StockOperation[]) => Promise<StockOperation[]>
  /** From the oldest. */
  stockToPass: () => Promise<StockToPass>
  /** Of those on the server, the ones the cashier has certainly asked for since. */
  passStock: (ids: string[]) => Promise<void>
  /** As the cashier has made them, to be shown in a QR. Undefined if the order is not here. */
  forQr: (orderId: string) => Promise<{ create: OrderCreate; cancel?: OrderCancel } | undefined>
  /** The cashier has shown its QR, or that of its cancellation: it no longer has to stand out. */
  markQrShown: (orderId: string, type: 'order' | 'cancel') => Promise<void>
  /** The operator has certainly asked the server for news since these cancellations were there. */
  passCancels: (orderIds: string[]) => Promise<void>
  /** The operator has seen that it is cancelled. Known only to this device: another one has to be told too. */
  seeCancellation: (orderId: string) => Promise<void>
  /** The orders just arrived that nobody has signalled yet, from now on signalled: so only one tab does, and only once. */
  tellArrivals: () => Promise<string[]>
  /** They have been on the screen: they are no longer new. */
  seeArrivals: (orderIds: string[]) => Promise<void>

  /**
   * Does nothing if the order is no longer as the operator saw it: so a second tap never moves it twice, and a tap meant for an
   * order to prepare does not move one just cancelled.
   */
  moveOrder: (orderId: string, from: OrderStatus, to: OrderStatus, cancelled?: boolean) => Promise<void>
  /** The last move made on this device, until it is undone or another device moves the same order. */
  lastMove: () => Promise<LastMove | null>
  /** Puts the order back where it was before this move, or does nothing if that is no longer the last one. */
  undoMove: (id: string) => Promise<void>
  /** Pieces ready to be sold: they add up to the stock, and the product is back on sale. */
  loadStock: (productId: number, quantity: number) => Promise<void>
  /**
   * Leaves `to` pieces of a load that has `from`, or saves nothing if it no longer has as many: so it is never corrected twice.
   * `left` is how many it has in the end.
   */
  correctLoad: (loadId: string, from: number, to: number) => Promise<{ saved: boolean; left: number }>
  /** The loads of a product, the latest first. */
  loads: (productId: number) => Promise<Load[]>
  /** What there is to know before counting a product. */
  counting: (productId: number) => Promise<Counting>
  /**
   * Registers the difference between the pieces counted and `seen`, the stock on the screen. Saves nothing if that is no longer
   * the stock, if they are the same, or if there is an evening open.
   */
  countStock: (productId: number, seen: number, counted: number) => Promise<CountOutcome>
  /** Does nothing if it is already so. `expected` is only for what is being remade. */
  setProductStatus: (productId: number, status: ProductStatus, expected?: number | null) => Promise<void>
  /** Null when nothing has arrived yet. Only for the cashier. */
  stockNews: () => Promise<NewsBatch | null>
  /** The cashier has been shown the news up to this one. */
  seeNews: (lastId: string) => Promise<void>

  queued: () => Promise<number>
  refused: () => Promise<number>
  /** From the oldest. */
  refusedOperations: () => Promise<RefusedOperation[]>
  /** Puts in the queue again those of the role now signed in, before what is waiting, and the closings after it. */
  retryRefused: () => Promise<void>
  /** The same, by itself and once, for those refused by a server that did not know their type: the one that now answers with these does. */
  retryUnknown: (types: string[]) => Promise<void>
  /** What the role now signed in has still to send. */
  unsent: () => Promise<Unsent>
  /** Who has something to send from this device. */
  claims: () => Promise<Claim[]>
  /** Null if this user can work on this device, or else those it is waiting for. */
  admit: (user: User) => Promise<Claim[] | null>
  /** The first operations to send, only of the role now signed in: the server would refuse the others. */
  pending: (limit: number, held?: ReadonlySet<string>, closings?: boolean) => Promise<Queued[]>
  /** Takes out of the queue what the server has answered about. `types`: the operations it understands, if it says so. */
  settle: (accepted: Answers['accepted'], refused: Answers['refused'], types?: string[]) => Promise<void>
  /** Whether this device is the one at work, as far as it knows. Null until the server has said it. */
  seat: () => Promise<Seat | null>
  /** What the server has to know of this device. Null for who has no seat. */
  identify: () => Promise<SeatRequest | null>
  /** What the server says of the seat. A command being saved ends first, and the next ones save nothing if the seat is lost. */
  hearSeat: (answer: SeatAnswer, at: number) => Promise<void>
  /** Also opens the database again if it had failed: Dexie never does it by itself. */
  syncState: () => Promise<SyncState>
  /**
   * The server does not have the log this device knows: it may have lost orders too. Until everything has been received again,
   * nothing is said to be on the server and no single page is saved.
   */
  doubtServer: () => Promise<void>
  /** Still so after a restart. */
  doubtsServer: () => Promise<boolean>
  /**
   * Saves a page received after the given cursor together with the new cursor, or nothing at all. `seated`: when it was read the
   * server knew that the seat belongs to this device, so after the last page it can work.
   */
  applyPage: (after: number, page: SyncPage, at: number, seated?: boolean) => Promise<void>
  /**
   * Same, but the page holds the whole log and its price list takes the place of the old one. Orders and evenings are never
   * removed, and those of this role that the server has lost go back in the queue. False if the server has lost the price
   * list too: then only the queue changes, because the old price list is better than none.
   */
  rebuild: (after: number, page: SyncPage, at: number, seated?: boolean) => Promise<boolean>
}

/** The first reception takes a few seconds, whatever the number of pages. */
const FIRST_RECEPTION_MS = 60_000

type Options = { user: () => User | null; now: () => number }

/** As the server does: it does not tell them apart by case or accents. */
const sameName = (a: string, b: string) => a.localeCompare(b, 'it', { sensitivity: 'base' }) === 0
const isClosing = ({ type }: Operation) => type === 'evening.close'

/** Once a version is on the devices it never changes: new tables and indexes go in a new `version()`, which keeps the data. */
export function openDatabase(options?: DexieOptions): Database {
  const db = new Dexie('comanda', options) as Database
  db.version(1).stores({ categories: 'id', products: 'id', queue: '++', meta: '' })
  db.version(2).stores({ evenings: 'id', orders: 'id, evening, unconfirmed', queue: '++, id', refused: 'id' })
  // `seen` was a mark for new orders, no longer used: now they are those nobody has started to prepare.
  db.version(3).upgrade((transaction) => transaction.table('orders').toCollection().modify({ seen: true }))
  // The previous app dropped the notes it received, and its cursor is already past them. With a cursor the server does not
  // have, everything is received again and replaced at once: see `rebuild`.
  db.version(4).upgrade(async (transaction) => {
    const meta = transaction.table<SyncState, string>('meta')
    const sync = await meta.get('sync')
    if (sync) await meta.put({ ...sync, cursor: Number.MAX_SAFE_INTEGER }, 'sync')
  })
  // The previous app dropped the quantities of the products too, and knew nothing of the movements of its orders.
  db.version(5)
    .stores({ movements: 'id, productId' })
    .upgrade(async (transaction) => {
      const orders = await transaction.table<OrderRow>('orders').toArray()
      await transaction.table<Movement>('movements').bulkPut(orders.flatMap(movementsOf))
      const meta = transaction.table<SyncState, string>('meta')
      const sync = await meta.get('sync')
      if (sync) await meta.put({ ...sync, cursor: Number.MAX_SAFE_INTEGER }, 'sync')
    })
  // The server left out what the previous app did not know: the operator's loads and the states of the products.
  db.version(6)
    .stores({ productStates: 'id', movements: 'id, productId, operation.at' })
    .upgrade(async (transaction) => {
      const meta = transaction.table<SyncState, string>('meta')
      const sync = await meta.get('sync')
      if (sync) await meta.put({ ...sync, cursor: Number.MAX_SAFE_INTEGER }, 'sync')
    })
  // The server left out the cancellations too, which the previous app did not know.
  db.version(7).upgrade(async (transaction) => {
    const meta = transaction.table<SyncState, string>('meta')
    const sync = await meta.get('sync')
    if (sync) await meta.put({ ...sync, cursor: Number.MAX_SAFE_INTEGER }, 'sync')
  })
  // The server left out the closings and reopenings too, which the previous app did not know.
  db.version(8).upgrade(async (transaction) => {
    const meta = transaction.table<SyncState, string>('meta')
    const sync = await meta.get('sync')
    if (sync) await meta.put({ ...sync, cursor: Number.MAX_SAFE_INTEGER }, 'sync')
  })
  // The server left out the counts too, which the previous app did not know.
  db.version(9).upgrade(async (transaction) => {
    const meta = transaction.table<SyncState, string>('meta')
    const sync = await meta.get('sync')
    if (sync) await meta.put({ ...sync, cursor: Number.MAX_SAFE_INTEGER }, 'sync')
  })
  // The previous app dropped the generation of the operations it received. Those in the queue have none, which is right.
  db.version(10).upgrade(async (transaction) => {
    const meta = transaction.table<SyncState, string>('meta')
    const sync = await meta.get('sync')
    if (sync) await meta.put({ ...sync, cursor: Number.MAX_SAFE_INTEGER }, 'sync')
  })
  // The previous app did not mark the cancellations it made for the operator who may not have them. Those still here go on being told.
  db.version(11).upgrade(async (transaction) => {
    const queued = await transaction.table<Queued>('queue').toArray()
    const refused = await transaction.table<Refused>('refused').toArray()
    for (const operation of [...queued, ...refused.map(({ operation }) => operation)]) {
      if (operation.type === 'order.cancel') await transaction.table<OrderRow>('orders').update(operation.data.order_id, { cancelToPass: true })
    }
  })
  return db
}

/** Another device has the seat, or this one has not received everything yet: nothing is saved. */
export class NotAtWork extends Error {
  override name = 'NotAtWork'
}

export function createLocalStore(db: Database, { user, now }: Options): LocalStore {
  const role = () => user()?.role
  const readSyncState = async () => ((await db.meta.get('sync')) as SyncState | undefined) ?? { cursor: 0, syncedAt: null }
  const readNews = async () => ((await db.meta.get('stockNews')) as NewsBatch | undefined) ?? null
  const isDoubtful = async () => (await db.meta.get('doubtful')) !== undefined
  const readSeats = async () => ((await db.meta.get('seats')) as Partial<Record<Role, Seat>> | undefined) ?? {}
  const readCurrentEvening = async () => currentEvening(await db.evenings.toArray())

  // From here on, only inside a transaction.

  const readOwners = async () => ((await db.meta.get('owners')) as Partial<Record<Role, string>> | undefined) ?? {}
  const queuedBy = (sender: Role | undefined) => db.queue.filter((operation) => senderOf(operation) === sender).count()
  const refusedBy = (sender: Role | undefined) => db.refused.filter(({ operation }) => senderOf(operation) === sender).count()

  /**
   * Whoever is signed in owns what the queue is about to hold, if nobody of the same role had something there. By name and not
   * by id: an account deleted by mistake can be created again.
   */
  const own = async () => {
    const current = user()
    if (!current) return
    const owners = await readOwners()
    if (owners[current.role] === current.username) return
    if (owners[current.role] && (await queuedBy(current.role)) > 0) return
    await db.meta.put({ ...owners, [current.role]: current.username }, 'owners')
  }

  const readClaims = async (): Promise<Claim[]> => {
    const owners = await readOwners()
    const doubtful = await db.meta.get('doubtful')
    const senders = (await db.queue.toArray()).map(senderOf)
    // What the server has lost can only be sent again by who sent it. Before this version the role was not saved.
    const roles = new Set<Role>([...senders, ...(typeof doubtful === 'string' ? [doubtful as Role] : [])])
    return [...roles].map((role) => ({ role, username: owners[role] ?? null, count: senders.filter((sender) => sender === role).length }))
  }

  /** Of the slip after the last one used: the same whether the evening is in progress or closed. */
  const nextNumberOf = async ({ id, data }: EveningOpen) => {
    const numbering = (await db.meta.get('numbering')) as Numbering | undefined
    if (numbering?.evening === id) return nextNumber(data.first_number, numbering.last, [])
    const received = toOrders(await db.orders.where('evening').equals(id).toArray())
    return nextNumber(data.first_number, null, received.map(({ number }) => number))
  }

  const track = async (records: OrderRecord[]): Promise<TrackedOrder[]> => {
    // Both are nearly always empty.
    const queued = new Set((await db.queue.toArray()).map(({ id }) => id))
    const refused = new Set(await db.refused.toCollection().primaryKeys())
    const doubtful = await isDoubtful()
    const shown = new Set(records.flatMap(({ id, cancel, qrShown, cancelQrShown }) => ((cancel ? cancelQrShown : qrShown) ? id : [])))
    const toPass = new Set(records.flatMap(({ id, cancelToPass }) => (cancelToPass ? id : [])))
    const opened = new Set((await db.evenings.toArray()).flatMap(({ id, open }) => (open ? id : [])))
    return toOrders(records).map((order) => {
      const sending = (id: string) => ({ queued: queued.has(id), refused: refused.has(id), doubtful })
      return {
        ...order,
        delivery: deliveryOf(order, sending(order.id)),
        cancelDelivery: order.cancellation && sendingOf(sending(cancelId(order.id))),
        cancelToPass: toPass.has(order.id),
        qrShown: shown.has(order.id),
        unopened: !opened.has(order.eveningId),
      }
    })
  }

  /** Tells whether it is something the operator has said now about a product: not what was known, nor an old state arriving late. */
  const apply = async (operation: Operation, fromServer: boolean): Promise<boolean> => {
    const ids = subjects(operation)
    const known = {
      evening: ids.evening === undefined ? undefined : await db.evenings.get(ids.evening),
      order: ids.order === undefined ? undefined : await db.orders.get(ids.order),
      product: ids.product === undefined ? undefined : await db.productStates.get(ids.product),
      movement: ids.movement === undefined ? undefined : (await db.movements.get(ids.movement)),
    }
    const { evening, order, product, movement } = merge(operation, { ...known, movement: known.movement?.operation }, fromServer)
    if (evening) await db.evenings.put(evening)
    if (product) await db.productStates.put({ ...product, ...(known.product?.scanned && known.product.last?.id === product.last?.id && { scanned: true }) })
    if (movement) await db.movements.put({ ...movementOf(movement), ...(known.movement?.scanned && { scanned: true }) })
    if (order) {
      const unconfirmed = order.create && !order.received ? 1 : undefined
      const arrival = await arrivalOf(order, known.order, fromServer)
      // What an operator who was there from before does not have to be told of again is not among what is received the first time.
      const isNews = operation.type === 'order.cancel' && !known.order?.cancel && role() === 'cashier' && (!fromServer || (await readSyncState()).syncedAt !== null)
      await db.orders.put({
        ...order, evening: order.create?.data.evening_id, unconfirmed, arrival,
        ...(order.create && { slip: undefined }),
        ...(isNews && { cancelToPass: true }),
      })
      await replaceMovements(known.order ? movementsOf(known.order) : [], movementsOf(order))
    }
    if (operation.type === 'stock.movement') return known.movement === undefined
    return operation.type === 'product.status' && product!.last === operation && known.product?.last?.id !== operation.id
  }

  /**
   * The only rule for what is new to the operator: an order this device did not have, not found the first time it receives
   * everything, and that nobody has touched. Being here only once, it never becomes new again.
   */
  const arrivalOf = async (order: OrderRecord, known: OrderRecord | undefined, fromServer: boolean) => {
    if (!order.create || order.status || order.cancel) return undefined
    if (known?.create) return known.arrival
    return fromServer && role() === 'operator' && (await readSyncState()).syncedAt !== null ? 'untold' : undefined
  }

  /** Null when it is unlimited, or not here. */
  const readStock = async (productId: number) => {
    const product = await db.products.get(productId)
    return product && isLimited(product) ? product.initialQuantity! + sumOf(await db.movements.where('productId').equals(productId).toArray()) : null
  }

  /** Usually nothing changes: the server sends back what this device has made. */
  const replaceMovements = async (before: Movement[], after: Movement[]) => {
    const same = (a: Movement) => (b: Movement) => a.id === b.id && a.quantity === b.quantity
    const gone = before.filter((movement) => !after.some(same(movement)))
    const added = after.filter((movement) => !before.some(same(movement)))
    if (gone.length > 0) await db.movements.bulkDelete(gone.map(({ id }) => id))
    if (added.length > 0) await db.movements.bulkPut(added)
  }

  /** One for each database: the app on the home screen and the browser are two, and so is a device whose data has been deleted. */
  const readDevice = async () => {
    let device = (await db.meta.get('device')) as string | undefined
    if (!device) await db.meta.put((device = crypto.randomUUID() as string), 'device')
    return device
  }

  /** Checked before saving: what the server would refuse must never be confirmed to the customer. */
  const perform = async (type: Operation['type'], author: Role, data: object, id: string = crypto.randomUUID(), at = now()) => {
    const seat = (await readSeats())[author]
    if (!canWork(seat)) throw new NotAtWork()
    const device = await readDevice()
    const operation = operationSchema.parse({ id, type, author, device, at, ...(seat?.generation && { generation: seat.generation }), data })
    await apply(operation, false)
    await own()
    await db.queue.add(operation)
    return operation.id
  }

  const changeEvening = async (type: 'evening.close' | 'evening.reopen', id: string) => {
    const sequence = sequenceOf(lastChange((await db.evenings.get(id))!)) + 1
    await perform(type, 'cashier', { evening_id: id, sequence })
  }

  const readMissing = async (): Promise<MissingEvening | null> => {
    if (await isDoubtful()) return null
    const evening = (await db.evenings.toArray()).find(isMissing)
    if (!evening) return null
    const orders = toOrders(await db.orders.where('evening').equals(evening.id).toArray())
    return { id: evening.id, orders: orders.length, open: orders.filter(isOpen).length }
  }

  const readUnfinished = async (eveningId: string): Promise<Unfinished> => {
    const orders = toOrders(await db.orders.toArray())
    return {
      open: orders.filter(isOpen).length,
      toVerify: orders.filter(isToVerify).length,
      queued: await db.queue.count(),
      refused: await db.refused.count(),
      doubtful: await isDoubtful(),
      another: currentEvening((await db.evenings.toArray()).filter(({ id }) => id !== eveningId)) !== null,
    }
  }

  /** Always with a higher sequence than any known: what was done before stays in the log. */
  const setStatus = (order: OrderRow, status: OrderStatus) => {
    const sequence = sequenceOf(order.status) + 1
    return perform('order.status', 'operator', { order_id: order.id, status, sequence })
  }

  const readLastMove = async (): Promise<LastMove | null> => {
    const move = (await db.meta.get('lastMove')) as SavedMove | undefined
    const order = move && (await db.orders.get(move.orderId))
    if (!order?.create || order.status?.id !== move?.id) return null
    const { number, customer } = order.create.data
    return { ...move!, to: order.status!.data.status, number, customer }
  }

  /** The operator's device tells that it has the orders, however they got here. */
  const confirmReceived = async () => {
    // Nobody looks at a device that has been replaced: the cashier must not believe that the order has got there.
    if (role() !== 'operator' || !canWork((await readSeats()).operator)) return
    for (const { id } of await db.orders.where('unconfirmed').equals(1).toArray()) {
      await perform('order.received', 'operator', { order_id: id })
    }
  }

  /** In front of what is already waiting, which is newer. */
  const putFirst = async (operations: Queued[]) => {
    if (operations.length === 0) return
    await own()
    const waiting = await db.queue.toArray()
    await db.queue.clear()
    await db.queue.bulkAdd([...operations, ...waiting])
  }

  /** After what is waiting, which they do not depend on, but before the closings: then the pieces are counted. */
  const putBeforeClosings = async (operations: Queued[]) => {
    if (operations.length === 0) return
    await own()
    const waiting = await db.queue.toArray()
    const first = waiting.findIndex(isClosing)
    if (first < 0) return void (await db.queue.bulkAdd(operations))
    await db.queue.clear()
    await db.queue.bulkAdd([...waiting.slice(0, first), ...operations, ...waiting.slice(first)])
  }

  /** Nobody takes in anything on a device that is not at work. */
  const mustWorkAs = async (reader: SeatRole) => {
    if (role() !== reader || !canWork((await readSeats())[reader])) throw new NotAtWork()
  }
  const fromQr = <T extends Operation>(operation: T) => ({ ...operation, via: 'qr' as const })

  const tellNews = async (news: StockNews[], at: number) => {
    if (news.length === 0) return
    const before = await readNews()
    await db.meta.put({ at, items: [...(before && !before.seen ? before.items : []), ...news], seen: false } satisfies NewsBatch, 'stockNews')
  }

  /** What the cashier is known to have. In doubt it is not here, and is shown again: then nothing happens. */
  const readPassed = async () => new Set(((await db.meta.get('passed')) as string[] | undefined) ?? [])
  /** What the operators have said about the stock and still counts, from the oldest: of a product, only the last state. */
  const readSaid = async (): Promise<StockOperation[]> => {
    const movements = (await db.movements.orderBy('operation.at').toArray()).flatMap(({ operation }) => (operation?.author === 'operator' ? operation : []))
    const states = (await db.productStates.toArray()).flatMap(({ last }) => (last?.type === 'product.status' ? last : []))
    return [...movements, ...states].sort((a, b) => a.at - b.at)
  }

  /**
   * The server may have lost them, and still have the closing before: the orders waiting would seem late. So they go first, without
   * waiting to know, which would hold paid orders back. If it has them already, nothing changes.
   */
  const resendReopenings = async () => {
    const known = new Set([...(await db.queue.toArray()), ...(await db.refused.toArray())].map(({ id }) => id))
    const changes = (await db.evenings.toArray()).flatMap((evening) => evening.changes ?? [])
    await putFirst(changes.filter(({ id, type, author }) => type === 'evening.reopen' && author === role() && !known.has(id)))
  }

  /** Once an evening seems closed its orders would seem late: so its closing goes after whatever is waiting, and the rest before. */
  const retry = async (again: Refused[]) => {
    if (again.length === 0) return
    const ofEvening = ({ type }: Operation) => type.startsWith('evening.')
    // What was read from a QR before what was then done with it: the two clocks may differ.
    const operations = again
      .map(({ operation }) => operation)
      .sort((a, b) => Number(ofEvening(b)) - Number(ofEvening(a)) || Number(!!b.via) - Number(!!a.via) || a.at - b.at)
    await putFirst(operations.filter((operation) => !isClosing(operation)))
    await own()
    await db.queue.bulkAdd(operations.filter(isClosing))
    await db.refused.bulkDelete(again.map(({ id }) => id))
  }

  /**
   * The closings come after everything else, and the reopenings before: an order
   * must never seem to have arrived after the closing only because it is sent again. The sequences say what counts in the end.
   */
  const requeueLost = async (page: SyncPage) => {
    const known = new Set([
      ...page.entries.flatMap(({ type, data }) => (type === 'operation' ? data.id : [])),
      ...(await db.queue.toArray()).map(({ id }) => id),
      ...(await db.refused.toArray()).map(({ id }) => id),
    ])
    const evenings = (await db.evenings.toArray()).flatMap((evening) => operationsOf({ evening }))
    const records = await db.orders.toArray()
    const orders = records.flatMap((order) => operationsOf({ order }))
    const moved = await db.movements.orderBy('operation.at').toArray()
    const products = await db.productStates.toArray()
    // Who made them sends them again too, once back online: whoever is first. The role tells which ones are of this device.
    const scanned = [
      ...records.flatMap(({ create, scanned }) => (create && scanned ? fromQr(create) : [])),
      ...records.flatMap(({ cancel, cancelScanned }) => (cancel && cancelScanned ? fromQr(cancel) : [])),
      ...moved.flatMap(({ operation, scanned }) => (operation && scanned ? fromQr(operation) : [])),
      ...products.flatMap(({ last, scanned }) => (last?.type === 'product.status' && scanned ? fromQr(last) : [])),
    ]
    const movements = moved.flatMap(({ operation }) => operation ?? [])
    // A load can also be the last word on its product.
    const states = products.flatMap((product) => operationsOf({ product })).filter(({ type }) => type === 'product.status')
    const others = [...orders, ...movements, ...states].sort((a, b) => a.at - b.at)
    const lost = ([...evenings.filter((operation) => !isClosing(operation)), ...scanned, ...others, ...evenings.filter(isClosing)] as Queued[])
      .filter((operation) => senderOf(operation) === role() && !known.has(operation.id))
    await putFirst(lost)
  }

  /**
   * On a device that has just received everything for the first time, the cancelled orders of the past evenings are no news.
   * Those whose evening is not known for sure are still told, and so are those this device has already worked on.
   */
  const seePast = async () => {
    const evenings = await db.evenings.toArray()
    // Once closed, the last one still counts as this one: somebody may still be waiting.
    const current = currentEvening(evenings) ?? lastEvening(evenings)
    if (!current) return
    const device = await db.meta.get('device')
    const past = new Set(evenings.flatMap(({ id, open }) => (open && id !== current.id ? id : [])))
    const isOver = ({ create, cancel, status }: OrderRow) => !!cancel && !!create && past.has(create.data.evening_id) && status?.device !== device
    await db.orders.filter(isOver).modify({ cancelSeen: true })
  }

  /** It has received everything there was when it took the seat. */
  const beginWork = async (at: number) => {
    const current = role()
    const seats = await readSeats()
    const seat = current && seats[current]
    if (seat?.state === 'receiving') await db.meta.put({ ...seats, [current!]: { ...seat, state: 'active', since: at } satisfies Seat }, 'seats')
  }

  /** `tell`: what the operator says is news for the cashier. */
  const save = async (page: SyncPage, at: number, tell: boolean, seated: boolean) => {
    const news: StockNews[] = []
    const { syncedAt } = await readSyncState()
    if (syncedAt === null && (await db.orders.count()) === 0) await db.meta.put(at, 'receiving')
    // In order: the latest entry about the same item wins.
    for (const { type, data } of page.entries) {
      if (type === 'category') await db.categories.put(data)
      else if (type === 'product') await db.products.put(data)
      else if ((await apply(data, true)) && (data.type === 'stock.movement' || data.type === 'product.status')) news.push(newsOf(data))
    }
    if (tell && role() === 'cashier') await tellNews(news, at)
    await db.meta.put({ cursor: page.cursor, syncedAt: page.more ? syncedAt : at }, 'sync')
    // Not before the last page, which may say that they were already confirmed.
    if (page.more) return
    if (seated) await beginWork(at)
    await confirmReceived()
    if (syncedAt !== null) return
    // Interrupted for long, the operator may have seen, or begun, an order cancelled only later.
    const since = at - (((await db.meta.get('receiving')) as number | undefined) ?? -Infinity)
    if (since >= 0 && since <= FIRST_RECEPTION_MS) await seePast()
    await db.meta.delete('receiving')
  }

  /**
   * The counts of the admin are made on the server, like the price list: nobody else could send again those it has lost, and
   * this device would go on with another stock.
   */
  const dropLostCounts = async (page: SyncPage) => {
    const kept = new Set(page.entries.flatMap(({ type, data }) => (type === 'operation' ? data.id : [])))
    await db.movements.filter(({ id, operation }) => operation?.author === 'admin' && !kept.has(id)).delete()
  }

  return {
    priceList: () =>
      db.transaction('r', db.categories, db.products, db.movements, db.productStates, async () => {
        const products = await db.products.toArray()
        const moved = await Promise.all(
          products.filter(isLimited).map(async ({ id }) => {
            return [id, sumOf(await db.movements.where('productId').equals(id).toArray())] as const
          }),
        )
        const states = new Map((await db.productStates.toArray()).map((record) => [record.id, record]))
        return onSale(await db.categories.toArray(), products, new Map(moved), (id) => stateOf(states.get(id)))
      }),
    evening: () =>
      db.transaction('r', db.evenings, db.orders, db.meta, async () => {
        const evening = await readCurrentEvening()
        if (!evening) return null
        return { id: evening.id, nextNumber: await nextNumberOf(evening) }
      }),
    orders: async () => toOrders(await db.orders.toArray()),
    trackedOrders: () => db.transaction('r', [db.evenings, db.orders, db.queue, db.refused, db.meta], async () => track(await db.orders.toArray())),
    delivery: (orderId) =>
      db.transaction('r', [db.evenings, db.orders, db.queue, db.refused, db.meta], async () => {
        const record = await db.orders.get(orderId)
        return record && (await track([record]))[0]?.delivery
      }),

    openEvening: (firstNumber) =>
      db.transaction('rw', db.evenings, db.orders, db.queue, db.meta, async () => {
        const evenings = await db.evenings.toArray()
        if (currentEvening(evenings)) return
        // Always the last one, even if the clock has gone back.
        const at = Math.max(now(), (lastEvening(evenings)?.at ?? -1) + 1)
        await perform('evening.open', 'cashier', { first_number: firstNumber }, undefined, at)
      }),
    closedEvening: () =>
      db.transaction('r', db.evenings, db.orders, db.meta, async () => {
        const evenings = await db.evenings.toArray()
        const last = lastEvening(evenings)
        if (!last || currentEvening(evenings)) return null
        const { id, at: openedAt } = last
        const orders = toOrders(await db.orders.where('evening').equals(id).toArray())
        const closedAt = lastChange(evenings.find((evening) => evening.id === id)!)!.at
        return { id, openedAt, closedAt, orders: orders.length, nextNumber: await nextNumberOf(last) }
      }),
    unfinished: (eveningId) =>
      db.transaction('r', [db.evenings, db.orders, db.queue, db.refused, db.meta], () => readUnfinished(eveningId)),
    closeEvening: (eveningId, seen) =>
      db.transaction('rw', [db.evenings, db.orders, db.queue, db.refused, db.meta], async () => {
        if ((await readCurrentEvening())?.id !== eveningId || !sameUnfinished(seen, await readUnfinished(eveningId))) return false
        await changeEvening('evening.close', eveningId)
        return true
      }),
    missingEvening: () => db.transaction('r', db.evenings, db.orders, db.meta, readMissing),
    closeMissingEvening: (seen) =>
      db.transaction('rw', db.evenings, db.orders, db.queue, db.meta, async () => {
        const now = await readMissing()
        if (now?.id !== seen.id || now.orders !== seen.orders || now.open !== seen.open) return false
        await changeEvening('evening.close', seen.id)
        return true
      }),
    reopenEvening: (eveningId) =>
      db.transaction('rw', db.evenings, db.queue, db.meta, async () => {
        const evenings = await db.evenings.toArray()
        if (currentEvening(evenings) || lastEvening(evenings)?.id !== eveningId) return false
        await changeEvening('evening.reopen', eveningId)
        return true
      }),
    confirmOrder: ({ id, number, customer, note, lines }, accepted = []) =>
      db.transaction('rw', [db.evenings, db.orders, db.movements, db.queue, db.meta], async () => {
        if ((await db.orders.get(id))?.create) return []
        const evening = await readCurrentEvening()
        if (!evening) throw new Error('No evening open')
        const waiting = toOrders(await db.orders.toArray()).filter((order) => order.number === number && isOpen(order))
        const unanswered = waiting.filter((order) => !accepted.includes(order.id))
        if (unanswered.length > 0) return unanswered
        const cleanNote = cleanText(note, MAX_NOTE_LENGTH)
        const data = {
          evening_id: evening.id,
          number,
          customer: cleanText(customer, MAX_CUSTOMER_LENGTH),
          ...(cleanNote && { note: cleanNote }),
          lines: lines.map((line) => ({
            product_id: line.productId,
            name: line.name,
            price_cents: line.priceCents,
            quantity: line.quantity,
          })),
        }
        await perform('order.create', 'cashier', data, id)
        await db.meta.put({ evening: evening.id, last: number } satisfies Numbering, 'numbering')
        return []
      }),

    cancelOrder: (orderId, seen, { restock, reason, money }) =>
      db.transaction('rw', [db.evenings, db.orders, db.movements, db.queue, db.meta], async () => {
        const order = await db.orders.get(orderId)
        if (!order?.create || order.cancel || (order.status?.data.status ?? 'new') !== seen) return false
        const cleanReason = cleanText(reason, MAX_REASON_LENGTH)
        if (seen === 'delivered' && !money) throw new Error('What became of the money is not known')
        const outcome = seen === 'delivered' ? { restock: false, money } : { restock }
        await perform('order.cancel', 'cashier', { order_id: orderId, ...outcome, ...(cleanReason && { reason: cleanReason }) }, cancelId(orderId))
        return true
      }),
    resolveOrder: (orderId, money) =>
      db.transaction('rw', [db.evenings, db.orders, db.movements, db.queue, db.meta], async () => {
        const record = await db.orders.get(orderId)
        const [order] = record ? toOrders([record]) : []
        if (!order || !isToVerify(order)) return false
        await perform('order.resolve', 'cashier', { order_id: orderId, money }, resolveId(orderId))
        return true
      }),
    toVerify: async () => toOrders(await db.orders.toArray()).filter(isToVerify),
    importOrder: (operation) =>
      db.transaction('rw', [db.evenings, db.orders, db.movements, db.queue, db.meta], async () => {
        await mustWorkAs('operator')
        const before = await db.orders.get(operation.id)
        const known = before?.create !== undefined
        if (!known) {
          await apply(operation, false)
          const order = (await db.orders.get(operation.id))!
          // Who has just read it needs no sound, but still has to find its card.
          await db.orders.put({ ...order, scanned: true, ...(!order.status && !order.cancel && { arrival: 'told' }) })
          await own()
          await db.queue.add(fromQr(operation))
          if (!order.received) await perform('order.received', 'operator', { order_id: operation.id })
        }
        return { known, order: toOrders([(await db.orders.get(operation.id))!])[0]! }
      }),
    importCancel: (operation, slip) =>
      db.transaction('rw', [db.evenings, db.orders, db.movements, db.queue, db.meta], async () => {
        await mustWorkAs('operator')
        const { order_id: orderId } = operation.data
        const before = await db.orders.get(orderId)
        const known = before?.cancel !== undefined
        // Told by the server, but nobody here could call it by name.
        if (known && !before.create && !before.cancelSeen) await db.orders.put({ ...before, slip })
        if (!known) {
          await apply(operation, false)
          const order = (await db.orders.get(orderId))!
          await db.orders.put({ ...order, cancelScanned: true, ...(!order.create && { slip }) })
          await own()
          await db.queue.add(fromQr(operation))
        }
        const [order = null] = toOrders([(await db.orders.get(orderId))!])
        return { slip: order ?? slip, order, known }
      }),
    unknownCancelled: async () => {
      const records = await db.orders.filter(({ create, cancel, cancelSeen, slip }) => !create && !!cancel && !!slip && !cancelSeen).toArray()
      return records.map(({ id, cancel, slip }) => ({ id, at: cancel!.at, reason: cancel!.data.reason ?? null, ...slip! })).sort((a, b) => a.at - b.at)
    },
    importStock: (operations) =>
      db.transaction('rw', [db.movements, db.productStates, db.queue, db.meta], async () => {
        await mustWorkAs('cashier')
        const added: StockOperation[] = []
        for (const operation of operations) {
          const isState = operation.type === 'product.status'
          if (!isState && (await db.movements.get(operation.id))) continue
          const isNews = await apply(operation, false)
          // A state that something later has already taken the place of: it changes nothing, wherever it arrives.
          if (isState && !isNews) continue
          if (isState) await db.productStates.update(operation.data.product_id, { scanned: true })
          else await db.movements.update(operation.id, { scanned: true })
          added.push(operation)
        }
        await putBeforeClosings(added.map(fromQr))
        await tellNews(added.flatMap((operation) => (operation.type === 'stock.adjustment' ? [] : newsOf(operation))), now())
        return added
      }),
    stockToPass: () =>
      db.transaction('r', [db.movements, db.productStates, db.queue, db.refused, db.meta], async () => {
        const passed = await readPassed()
        const operations = (await readSaid()).filter(({ id }) => !passed.has(id))
        if (operations.length === 0 || (await isDoubtful())) return { operations, onServer: [] }
        const here = new Set([...(await db.queue.toArray()).map(({ id }) => id), ...(await db.refused.toCollection().primaryKeys())])
        return { operations, onServer: operations.flatMap(({ id }) => (here.has(id) ? [] : id)) }
      }),
    passStock: (ids) =>
      db.transaction('rw', [db.movements, db.productStates, db.meta], async () => {
        // Without those that no longer count.
        const said = new Set((await readSaid()).map(({ id }) => id))
        await db.meta.put([...(await readPassed()), ...ids].filter((id) => said.has(id)), 'passed')
      }),
    forQr: async (orderId) => {
      const order = await db.orders.get(orderId)
      return order?.create && { create: order.create, ...(order.cancel && { cancel: order.cancel }) }
    },
    markQrShown: async (orderId, type) => void (await db.orders.update(orderId, type === 'cancel' ? { cancelQrShown: true } : { qrShown: true })),
    passCancels: (orderIds) =>
      db.transaction('rw', db.orders, async () => {
        for (const id of orderIds) await db.orders.update(id, { cancelToPass: undefined })
      }),
    seeCancellation: (orderId) =>
      db.transaction('rw', db.orders, async () => {
        const order = await db.orders.get(orderId)
        if (order?.cancel) await db.orders.put({ ...order, cancelSeen: true })
      }),
    tellArrivals: () =>
      db.transaction('rw', db.orders, async () => {
        const untold = await db.orders.filter((order) => arrivalIn(order) === 'untold').toArray()
        if (untold.length > 0) await db.orders.bulkPut(untold.map((order) => ({ ...order, arrival: 'told' })))
        return untold.map(({ id }) => id)
      }),
    seeArrivals: (orderIds) =>
      db.transaction('rw', db.orders, async () => {
        const seen = (await db.orders.bulkGet(orderIds)).filter((order) => order?.arrival !== undefined) as OrderRow[]
        if (seen.length > 0) await db.orders.bulkPut(seen.map((order) => ({ ...order, arrival: undefined })))
      }),

    moveOrder: (orderId, from, to, cancelled = false) =>
      db.transaction('rw', [db.evenings, db.orders, db.movements, db.queue, db.meta], async () => {
        const order = await db.orders.get(orderId)
        if (!order?.create || !!order.cancel !== cancelled || (order.status?.data.status ?? 'new') !== from) return
        const id = await setStatus(order, to)
        await db.meta.put({ id, orderId, from } satisfies SavedMove, 'lastMove')
      }),
    lastMove: () => db.transaction('r', db.orders, db.meta, readLastMove),
    undoMove: (id) =>
      db.transaction('rw', [db.evenings, db.orders, db.movements, db.queue, db.meta], async () => {
        const move = await readLastMove()
        if (move?.id !== id) return
        await setStatus((await db.orders.get(move.orderId))!, move.from)
        await db.meta.delete('lastMove')
      }),

    loadStock: (productId, quantity) =>
      db.transaction('rw', [db.movements, db.productStates, db.queue, db.meta], async () => {
        const sequence = sequenceOf((await db.productStates.get(productId))?.last) + 1
        await perform('stock.movement', 'operator', { product_id: productId, kind: 'load', quantity, sequence })
      }),
    correctLoad: (loadId, from, to) =>
      db.transaction('rw', [db.movements, db.productStates, db.queue, db.meta], async () => {
        const productId = (await db.movements.get(loadId))!.productId
        const load = loadsOf(await db.movements.where('productId').equals(productId).toArray()).find(({ id }) => id === loadId)!
        if (load.actual !== from || to < 0) return { saved: false, left: load.actual }
        // The same on every device: if another one is correcting the same pieces, the server keeps only one of the two. It may
        // already be taken, when a version different from ours was kept of an earlier correction.
        const id = nameUuid(loadId, `correction:${from}`)
        const data = { product_id: productId, kind: 'correction', quantity: to - from, corrects: loadId }
        await perform('stock.movement', 'operator', data, (await db.movements.get(id)) ? undefined : id)
        return { saved: true, left: to }
      }),
    loads: async (productId) => loadsOf(await db.movements.where('productId').equals(productId).toArray()),
    counting: (productId) =>
      db.transaction('r', db.evenings, db.orders, db.movements, db.meta, async () => ({
        closed: allClosed(await db.evenings.toArray()),
        undelivered: undelivered(toOrders(await db.orders.toArray()), productId),
        doubtful: await isDoubtful(),
      })),
    countStock: (productId, seen, counted) =>
      db.transaction('rw', [db.evenings, db.products, db.movements, db.queue, db.meta], async () => {
        if (!isCounted(counted)) throw new Error('Not a number of pieces')
        if (!allClosed(await db.evenings.toArray())) return 'open'
        if ((await readStock(productId)) !== seen) return 'changed'
        if (counted === seen) return 'same'
        const last = lastAdjustment(await db.movements.where('productId').equals(productId).toArray())
        const sequence = (last?.data.sequence ?? 0) + 1
        const data = { product_id: productId, quantity: counted - seen, sequence }
        await perform('stock.adjustment', 'operator', data, adjustmentId(productId, sequence))
        return 'saved'
      }),
    setProductStatus: (productId, status, expected = null) =>
      db.transaction('rw', [db.movements, db.productStates, db.queue, db.meta], async () => {
        const record = await db.productStates.get(productId)
        const known = stateOf(record)
        if (known.status === status && known.expected === expected) return
        const data = { product_id: productId, status, sequence: sequenceOf(record?.last) + 1, ...(expected !== null && { expected }) }
        await perform('product.status', 'operator', data)
      }),
    stockNews: readNews,
    seeNews: (lastId) =>
      db.transaction('rw', db.meta, async () => {
        const news = await readNews()
        const last = news?.items.findIndex(({ id }) => id === lastId) ?? -1
        if (!news || last < 0) return
        // More may have arrived in the meantime.
        const others = news.items.slice(last + 1)
        await db.meta.put(others.length > 0 ? { ...news, items: others } : { ...news, seen: true }, 'stockNews')
      }),

    queued: () => db.queue.count(),
    refused: () => db.refused.count(),
    refusedOperations: () =>
      db.transaction('r', db.refused, db.orders, db.products, async () => {
        const all = (await db.refused.toArray()).sort((a, b) => a.operation.at - b.operation.at)
        return Promise.all(
          all.map(async (item) => {
            const ids = subjects(item.operation)
            const { data } = item.operation
            const order = ids.order === undefined ? undefined : (await db.orders.get(ids.order))?.create?.data
            const product = 'product_id' in data ? await db.products.get(data.product_id) : undefined
            return { ...item, ...(order && { order: { number: order.number, customer: order.customer } }), ...(product && { product: product.name }) }
          }),
        )
      }),
    retryRefused: () =>
      db.transaction('rw', db.queue, db.refused, db.meta, async () => {
        await retry(await db.refused.filter(({ operation }) => senderOf(operation) === role()).toArray())
      }),
    retryUnknown: (types) =>
      db.transaction('rw', db.queue, db.refused, db.meta, async () => {
        await retry(await db.refused.filter(({ operation, known }) => senderOf(operation) === role() && !known && types.includes(kindOf(operation))).toArray())
      }),
    unsent: () =>
      db.transaction('r', db.queue, db.refused, db.meta, async () => ({
        queued: await queuedBy(role()),
        refused: await refusedBy(role()),
        doubtful: await isDoubtful(),
      })),
    claims: () => db.transaction('r', db.queue, db.meta, readClaims),
    admit: (next) =>
      db.transaction('rw', db.queue, db.meta, async () => {
        const claims = await readClaims()
        if (claims.length === 0) return null
        const mine = claims.find((claim) => claim.role === next.role)
        if (!mine || (mine.username !== null && !sameName(mine.username, next.username))) return claims
        // A queue made before this version: it belongs to the first one of that role to enter.
        if (mine.username === null) await db.meta.put({ ...(await readOwners()), [next.role]: next.username }, 'owners')
        return null
      }),
    pending: (limit, held = new Set(), closings = true) =>
      db.transaction('r', db.queue, db.meta, async () => {
        // A closing waits until it is known which orders the server has lost: they have to get there first.
        const doubtful = await isDoubtful()
        return db.queue
          .filter((operation) => senderOf(operation) === role() && !held.has(operation.id) && !((doubtful || !closings) && isClosing(operation)))
          .limit(limit)
          .toArray()
      }),
    settle: (accepted, refused, types = []) =>
      db.transaction('rw', db.queue, db.refused, async () => {
        for (const { id, reason } of refused) {
          const operation = await db.queue.where('id').equals(id).first()
          if (operation) await db.refused.put({ id, reason, operation, ...(types.includes(kindOf(operation)) && { known: true }) })
        }
        await db.queue
          .where('id')
          .anyOf([...accepted, ...refused.map(({ id }) => id)])
          .delete()
      }),
    seat: async () => {
      const current = role()
      return (current && (await readSeats())[current]) ?? null
    },
    identify: () =>
      db.transaction('rw', db.queue, db.refused, db.meta, async () => {
        const current = role()
        if (!current || current === 'admin') return null
        const left = (await isDoubtful()) ? null : { queued: await queuedBy(current), refused: await refusedBy(current) }
        return describeSeat(current satisfies SeatRole, await readDevice(), (await readSeats())[current], left)
      }),
    hearSeat: (answer, at) =>
      db.transaction('rw', db.meta, async () => {
        const seats = await readSeats()
        const known = seats[answer.role]
        const next = followSeat(known, answer, at, (await readSyncState()).syncedAt !== null)
        if (!next) return
        await db.meta.put({ ...seats, [answer.role]: next }, 'seats')
        // Another device has used other slips in the meantime: it goes on from the highest number known.
        if (known && next.state === 'receiving' && answer.role === 'cashier') await db.meta.delete('numbering')
      }),
    async syncState() {
      if (!db.isOpen()) await db.open()
      return readSyncState()
    },
    doubtServer: () =>
      db.transaction('rw', [db.evenings, db.queue, db.refused, db.meta], async () => {
        await own()
        await db.meta.put(role() ?? true, 'doubtful')
        await resendReopenings()
      }),
    doubtsServer: isDoubtful,
    applyPage: (after, page, at, seated = true) =>
      db.transaction('rw', db.tables, async () => {
        // Another tab has moved on in the meantime: this page would bring old data back.
        const { cursor, syncedAt } = await readSyncState()
        // On a device that is receiving everything for the first time nothing is newer than the rest.
        if (cursor === after && !(await isDoubtful())) await save(page, at, syncedAt !== null, seated)
      }),
    rebuild: (after, page, at, seated = true) =>
      db.transaction('rw', db.tables, async () => {
        if ((await readSyncState()).cursor !== after) return true
        await requeueLost(page)
        if (!page.entries.some(({ type }) => type !== 'operation')) return false
        await db.categories.clear()
        await db.products.clear()
        await save(page, at, false, seated)
        await dropLostCounts(page)
        await db.meta.delete('doubtful')
        return true
      }),
  }
}

/** Without what cannot be stored or shown: half emojis, control characters, extra spaces. */
function cleanText(typed: string, maxLength: number): string {
  const text = typed.replace(/\p{Cs}/gu, '').replace(/[\p{Cc}\s]+/gu, ' ').trim()
  return [...text].slice(0, maxLength).join('').trim()
}
