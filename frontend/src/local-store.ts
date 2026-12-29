import { Dexie, type DexieOptions, type EntityTable, type Table } from 'dexie'
import type { Line } from './cart'
import { currentEvening, merge, operationsOf, subjects, toOrders, type EveningRecord, type Order, type OrderRecord } from './merge'
import { nextNumber } from './numbering'
import { isLimited, onSale, type Category, type CategoryOnSale, type Product } from './on-sale'
import { MAX_CUSTOMER_LENGTH, MAX_NOTE_LENGTH, operation as operationSchema, type Operation } from './operations'
import type { Role } from './session'
import { movementsOf, sumOf, type Movement } from './stock'
import type { Answers, SyncPage } from './sync-page'

export type SyncState = {
  /** Position in the server's log up to which this device has received everything. */
  cursor: number
  /** When everything on the server was last received, or null if it never happened. */
  syncedAt: number | null
}

/** The last slip used on this device, saved with its order. */
type Numbering = { evening: string; last: number }

/** Two copies of what is in the record, only to search by it. */
type OrderRow = OrderRecord & {
  evening?: string
  /** Set while the operator has not confirmed it yet. */
  unconfirmed?: 1
}

export type Refused = { id: string; reason: string; operation: Operation }

type Database = Dexie & {
  categories: EntityTable<Category, 'id'>
  products: EntityTable<Product, 'id'>
  evenings: EntityTable<EveningRecord, 'id'>
  orders: EntityTable<OrderRow, 'id'>
  /** The movements of the stock made by the orders above: always those of `movementsOf`. */
  movements: EntityTable<Movement, 'id'>
  /** Operations waiting to be sent, in the order they were made. Only the server's answer takes them out. */
  queue: Table<Operation, number>
  /** Operations the server will never accept, with the reason. */
  refused: EntityTable<Refused, 'id'>
  /** Single values, each under its own key. */
  meta: Table<unknown, string>
}

/** The evening in progress and the slip for the next order. */
export type Evening = { id: string; nextNumber: number }

/** The id is chosen when the order is started, so confirming twice creates one order. The rest is what the screen shows. */
export type NewOrder = { id: string; number: number; customer: string; note: string; lines: Line[] }

/** The data cashier and operator work on. */
export type LocalStore = {
  priceList: () => Promise<CategoryOnSale[]>
  /** Null when there is none. */
  evening: () => Promise<Evening | null>
  /** Oldest first. */
  orders: () => Promise<Order[]>
  /** Does nothing if there is already one open. */
  openEvening: (firstNumber: number) => Promise<void>
  confirmOrder: (order: NewOrder) => Promise<void>
  /** The operator has noticed these orders. It stays on this device. */
  markSeen: (orderIds: string[]) => Promise<void>

  queued: () => Promise<number>
  refused: () => Promise<number>
  /** The first operations to send, only of the role now signed in: the server would refuse the others. */
  pending: (limit: number) => Promise<Operation[]>
  /** Takes out of the queue what the server has answered about. */
  settle: (accepted: Answers['accepted'], refused: Answers['refused']) => Promise<void>
  /** Also opens the database again if it had failed: Dexie never does it by itself. */
  syncState: () => Promise<SyncState>
  /** Saves a page received after the given cursor together with the new cursor, or nothing at all. */
  applyPage: (after: number, page: SyncPage, at: number) => Promise<void>
  /**
   * Same, but the page holds the whole log and its price list takes the place of the old one. Orders and evenings are never
   * removed, and those of this role that the server has lost go back in the queue. False if the server has lost the price
   * list too: then only the queue changes, because the old price list is better than none.
   */
  rebuild: (after: number, page: SyncPage, at: number) => Promise<boolean>
}

type Options = { role: () => Role | undefined; now: () => number }

/** Once a version is on the devices it never changes: new tables and indexes go in a new `version()`, which keeps the data. */
export function openDatabase(options?: DexieOptions): Database {
  const db = new Dexie('comanda', options) as Database
  db.version(1).stores({ categories: 'id', products: 'id', queue: '++', meta: '' })
  db.version(2).stores({ evenings: 'id', orders: 'id, evening, unconfirmed', queue: '++, id', refused: 'id' })
  // What was already on the device before the orders could be marked is not news.
  db.version(3).upgrade((transaction) => transaction.table<OrderRow>('orders').toCollection().modify({ seen: true }))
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
  return db
}

export function createLocalStore(db: Database, { role, now }: Options): LocalStore {
  const readSyncState = async () => ((await db.meta.get('sync')) as SyncState | undefined) ?? { cursor: 0, syncedAt: null }
  const readCurrentEvening = async () => currentEvening(await db.evenings.toArray())

  // From here on, only inside a transaction.

  const apply = async (operation: Operation, fromServer: boolean) => {
    const ids = subjects(operation)
    const known = {
      evening: ids.evening === undefined ? undefined : await db.evenings.get(ids.evening),
      order: ids.order === undefined ? undefined : await db.orders.get(ids.order),
    }
    const { evening, order } = merge(operation, known, fromServer)
    if (evening) await db.evenings.put(evening)
    if (order) {
      const unconfirmed = order.create && !order.received ? 1 : undefined
      await db.orders.put({ ...order, evening: order.create?.data.evening_id, unconfirmed })
      await replaceMovements(known.order ? movementsOf(known.order) : [], movementsOf(order))
    }
  }

  /** Usually nothing changes: the server sends back what this device has made. */
  const replaceMovements = async (before: Movement[], after: Movement[]) => {
    const same = (a: Movement) => (b: Movement) => a.id === b.id && a.quantity === b.quantity
    const gone = before.filter((movement) => !after.some(same(movement)))
    const added = after.filter((movement) => !before.some(same(movement)))
    if (gone.length > 0) await db.movements.bulkDelete(gone.map(({ id }) => id))
    if (added.length > 0) await db.movements.bulkPut(added)
  }

  /** Checked before saving: what the server would refuse must never be confirmed to the customer. */
  const perform = async (type: Operation['type'], author: Role, data: object, id: string = crypto.randomUUID()) => {
    let device = await db.meta.get('device')
    if (!device) await db.meta.put((device = crypto.randomUUID()), 'device')
    const operation = operationSchema.parse({ id, type, author, device, at: now(), data })
    await apply(operation, false)
    await db.queue.add(operation)
  }

  /** The operator's device tells that it has the orders, however they got here. */
  const confirmReceived = async () => {
    if (role() !== 'operator') return
    for (const { id } of await db.orders.where('unconfirmed').equals(1).toArray()) {
      await perform('order.received', 'operator', { order_id: id })
    }
  }

  const requeueLost = async (page: SyncPage) => {
    const known = new Set([
      ...page.entries.flatMap(({ type, data }) => (type === 'operation' ? data.id : [])),
      ...(await db.queue.toArray()).map(({ id }) => id),
      ...(await db.refused.toArray()).map(({ id }) => id),
    ])
    const evenings = (await db.evenings.toArray()).flatMap((evening) => operationsOf({ evening }))
    const orders = (await db.orders.toArray()).flatMap((order) => operationsOf({ order }))
    const lost = [...evenings, ...orders.sort((a, b) => a.at - b.at)].filter(({ id, author }) => author === role() && !known.has(id))
    await db.queue.bulkAdd(lost)
  }

  const save = async (page: SyncPage, at: number) => {
    // In order: the latest entry about the same item wins.
    for (const { type, data } of page.entries) {
      if (type === 'category') await db.categories.put(data)
      else if (type === 'product') await db.products.put(data)
      else await apply(data, true)
    }
    const { syncedAt } = await readSyncState()
    await db.meta.put({ cursor: page.cursor, syncedAt: page.more ? syncedAt : at }, 'sync')
    // Not before the last page, which may say that they were already confirmed.
    if (!page.more) await confirmReceived()
  }

  return {
    priceList: () =>
      db.transaction('r', db.categories, db.products, db.movements, async () => {
        const products = await db.products.toArray()
        const moved = await Promise.all(
          products.filter(isLimited).map(async ({ id }) => {
            return [id, sumOf(await db.movements.where('productId').equals(id).toArray())] as const
          }),
        )
        return onSale(await db.categories.toArray(), products, new Map(moved))
      }),
    evening: () =>
      db.transaction('r', db.evenings, db.orders, db.meta, async () => {
        const evening = await readCurrentEvening()
        if (!evening) return null
        const { id, data } = evening
        const numbering = (await db.meta.get('numbering')) as Numbering | undefined
        if (numbering?.evening === id) return { id, nextNumber: nextNumber(data.first_number, numbering.last, []) }
        const received = toOrders(await db.orders.where('evening').equals(id).toArray())
        return { id, nextNumber: nextNumber(data.first_number, null, received.map(({ number }) => number)) }
      }),
    orders: async () => toOrders(await db.orders.toArray()),

    openEvening: (firstNumber) =>
      db.transaction('rw', db.evenings, db.orders, db.queue, db.meta, async () => {
        if (await readCurrentEvening()) return
        await perform('evening.open', 'cashier', { first_number: firstNumber })
      }),
    confirmOrder: ({ id, number, customer, note, lines }) =>
      db.transaction('rw', [db.evenings, db.orders, db.movements, db.queue, db.meta], async () => {
        if ((await db.orders.get(id))?.create) return
        const evening = await readCurrentEvening()
        if (!evening) throw new Error('No evening open')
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
      }),

    markSeen: async (orderIds) => {
      await db.orders.where('id').anyOf(orderIds).modify({ seen: true })
    },

    queued: () => db.queue.count(),
    refused: () => db.refused.count(),
    pending: (limit) =>
      db.queue
        .filter(({ author }) => author === role())
        .limit(limit)
        .toArray(),
    settle: (accepted, refused) =>
      db.transaction('rw', db.queue, db.refused, async () => {
        for (const { id, reason } of refused) {
          const operation = await db.queue.where('id').equals(id).first()
          if (operation) await db.refused.put({ id, reason, operation })
        }
        await db.queue
          .where('id')
          .anyOf([...accepted, ...refused.map(({ id }) => id)])
          .delete()
      }),
    async syncState() {
      if (!db.isOpen()) await db.open()
      return readSyncState()
    },
    applyPage: (after, page, at) =>
      db.transaction('rw', db.tables, async () => {
        // Another tab has moved on in the meantime: this page would bring old data back.
        if ((await readSyncState()).cursor === after) await save(page, at)
      }),
    rebuild: (after, page, at) =>
      db.transaction('rw', db.tables, async () => {
        if ((await readSyncState()).cursor !== after) return true
        await requeueLost(page)
        if (!page.entries.some(({ type }) => type !== 'operation')) return false
        await db.categories.clear()
        await db.products.clear()
        await save(page, at)
        return true
      }),
  }
}

/** Without what cannot be stored or shown: half emojis, control characters, extra spaces. */
function cleanText(typed: string, maxLength: number): string {
  const text = typed.replace(/\p{Cs}/gu, '').replace(/[\p{Cc}\s]+/gu, ' ').trim()
  return [...text].slice(0, maxLength).join('').trim()
}
