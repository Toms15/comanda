import { Dexie } from 'dexie'
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb'
import { describe, expect, test } from 'vitest'
import mergeCases from '../../shared/merge-cases.json'
import { adviseRestock, isToVerify, type CancelChoice } from './cancellation'
import type { Delivery } from './delivery'
import { openDatabase, type LocalStore } from './local-store'
import type { Order } from './merge'
import { byUrgency, ofEvening } from './order-search'
import { ownersOf } from './open-orders'
import type { Money, Operation, OrderStatus } from './operations'
import { cancelId, resolveId } from './operations'
import type { OperatorContact } from './operator-contact'
import { toPrepare } from './preparation'
import { movementsOf } from './stock'
import type { SyncStatus } from './sync'
import { readSyncPage, type SyncPage } from './sync-page'
import { category, createDatabase, createDevice, createServer, news, openApp, product } from './sync-fakes'

const uuid = () => crypto.randomUUID() as string
const entry = (data: unknown) => ({ type: 'operation', data })
const list = [category(1, 'Panini'), product(1, 'Salamella', 550, { initial_quantity: 30 })]
const choice = (more: Partial<CancelChoice> = {}): CancelChoice => ({ restock: false, reason: '', money: null, ...more })

let clock = Date.UTC(2026, 7, 14, 18)
const DEVICE = uuid()
const operation = (id: string, type: string, author: string, data: object, at = ++clock) => ({ id, type, author, device: DEVICE, at, data }) as Operation
const status = (orderId: string, status: OrderStatus, sequence: number) => operation(uuid(), 'order.status', 'operator', { order_id: orderId, status, sequence })
const cancel = (orderId: string, data: { restock: boolean; reason?: string; money?: Money }) => operation(cancelId(orderId), 'order.cancel', 'cashier', { order_id: orderId, ...data })
const resolve = (orderId: string, money: Money) => operation(resolveId(orderId), 'order.resolve', 'cashier', { order_id: orderId, money })
const sale = (id: string, quantity: number, number = 1) =>
  operation(id, 'order.create', 'cashier', { evening_id: DEVICE, number, customer: 'Mario', lines: [{ product_id: 1, name: 'Salamella', price_cents: 550, quantity }] })

async function receive(store: LocalStore, ...entries: unknown[]) {
  const { cursor } = await store.syncState()
  const app = openApp(createServer(news(cursor + entries.length, entries)), store)
  await app.idleFor(3000)
  app.sync.stop()
}
const stockOf = async (store: LocalStore) => (await store.priceList())[0]!.products[0]!.stock!.quantity

/** A cashier with one order of 5 pieces out of 30, already on the server. */
async function openStand() {
  const db = createDatabase()
  const store = createDevice('cashier', db, () => ++clock)
  await receive(store, ...list)
  await store.openEvening(1)
  const id = uuid()
  await store.confirmOrder({ id, number: 1, customer: 'Mario', note: '', lines: [{ productId: 1, name: 'Salamella', priceCents: 550, quantity: 5 }] })
  const order = async () => (await store.trackedOrders()).find((order) => order.id === id)!
  const queue = async () => (await db.queue.toArray()).filter(({ type }) => type === 'order.cancel' || type === 'order.resolve')
  return { db, store, id, order, queue }
}

describe('cancelling an order', () => {
  test('works on the device alone, and is sent after the order, which was still in the queue', async () => {
    const { db, store, id, order, queue } = await openStand()
    expect(await store.cancelOrder(id, 'new', choice({ restock: true, reason: '  Ha \n cambiato idea ' }))).toBe(true)

    expect(await order()).toMatchObject({ status: 'new', cancelDelivery: 'queued', cancellation: { reason: 'Ha cambiato idea', restock: true, money: null } })
    expect(await stockOf(store)).toBe(30)
    expect(await queue()).toMatchObject([{ id: cancelId(id), author: 'cashier', data: { order_id: id, restock: true, reason: 'Ha cambiato idea' } }])
    const server = createServer()
    await openApp(server, store).idleFor(3000)
    expect(server.sent.flat().map(({ type }) => type)).toEqual(['evening.open', 'order.create', 'order.cancel'])
    expect(await db.queue.count()).toBe(0)
    expect(await order()).toMatchObject({ cancelDelivery: 'server' })
  })

  test('without a reason, and with the pieces that do not go back', async () => {
    const { store, id, queue } = await openStand()
    await store.cancelOrder(id, 'new', choice({ reason: ' \n' }))
    expect((await queue())[0]!.data).toEqual({ order_id: id, restock: false })
    expect(await stockOf(store)).toBe(25)
  })

  test('twice, also from another tab and with another choice, counts once', async () => {
    const { db, store, id, queue } = await openStand()
    const other = createDevice('cashier', db)
    const saved = await Promise.all([store.cancelOrder(id, 'new', choice({ restock: true })), other.cancelOrder(id, 'new', choice())])
    expect(saved).toEqual([true, false])
    expect(await store.cancelOrder(id, 'new', choice())).toBe(false)
    expect(await queue()).toHaveLength(1)
    expect(await stockOf(store)).toBe(30)
  })

  test('saves nothing if the order is no longer as the cashier saw it', async () => {
    const { store, id, queue } = await openStand()
    await receive(store, entry(status(id, 'delivered', 1)))
    expect(await store.cancelOrder(id, 'new', choice({ restock: true }))).toBe(false)
    expect(await queue()).toEqual([])
    expect(await stockOf(store)).toBe(25)
  })

  test('if already delivered needs the outcome of the money, and the pieces never go back', async () => {
    const { store, id, order, queue } = await openStand()
    await receive(store, entry(status(id, 'delivered', 1)))
    await expect(store.cancelOrder(id, 'delivered', choice())).rejects.toThrow()
    expect(await store.cancelOrder(id, 'delivered', choice({ restock: true, money: 'refunded' }))).toBe(true)
    expect((await queue())[0]!.data).toEqual({ order_id: id, restock: false, money: 'refunded' })
    expect(await stockOf(store)).toBe(25)
    expect(isToVerify(await order())).toBe(false)
  })

  test('if it cannot be queued, nothing changes', async () => {
    const { db, store, id, order } = await openStand()
    db.queue.hook('creating', () => {
      throw new Error('QuotaExceeded')
    })
    await expect(store.cancelOrder(id, 'new', choice({ restock: true }))).rejects.toThrow()
    expect((await order()).cancellation).toBeNull()
    expect(await stockOf(store)).toBe(25)
  })

  test('is possible also for an order the server has refused', async () => {
    const { store, id, order } = await openStand()
    await openApp(createServer({ data: { ...news(2).data, accepted: [], refused: [{ id, reason: 'malformed' }] } }), store).idleFor(3000)
    expect(await order()).toMatchObject({ delivery: 'refused' })
    expect(await store.cancelOrder(id, 'new', choice())).toBe(true)
    expect(await order()).toMatchObject({ delivery: 'refused', cancelDelivery: 'queued' })
  })

  test('gives the number back, and stops what waits for the order', async () => {
    const { store, id } = await openStand()
    const again = () => store.confirmOrder({ id: uuid(), number: 1, customer: 'Anna', note: '', lines: [{ productId: 1, name: 'Salamella', priceCents: 550, quantity: 1 }] })
    expect(await again()).toMatchObject([{ id }])
    await store.cancelOrder(id, 'new', choice())
    expect(ownersOf(await store.orders(), 1)).toMatchObject([{ id, cancellation: {} }])
    expect(toPrepare(await store.orders())).toEqual([])
    expect(await again()).toEqual([])
    // A new slip all the same.
    expect((await store.evening())!.nextNumber).toBe(2)
  })
})

describe('an order to verify', () => {
  /** Cancelled offline, while the operator was delivering it. */
  async function crossed(restock = true) {
    const stand = await openStand()
    await stand.store.cancelOrder(stand.id, 'new', choice({ restock }))
    await receive(stand.store, entry(status(stand.id, 'delivered', 1)))
    return stand
  }

  test('is closed once by the outcome of the money, which takes the return away again', async () => {
    const { db, store, id, queue } = await crossed()
    expect((await store.toVerify()).map((order) => order.id)).toEqual([id])
    expect(await stockOf(store)).toBe(30)

    const other = createDevice('cashier', db)
    expect(await Promise.all([store.resolveOrder(id, 'kept'), other.resolveOrder(id, 'refunded')])).toEqual([true, false])
    expect(await store.toVerify()).toEqual([])
    expect(await stockOf(store)).toBe(25)
    expect((await queue()).at(-1)).toMatchObject({ id: resolveId(id), type: 'order.resolve', data: { order_id: id, money: 'kept' } })
  })

  test('with nothing gone back, there is nothing to take away', async () => {
    const { store, id } = await crossed(false)
    await store.resolveOrder(id, 'refunded')
    expect(await stockOf(store)).toBe(25)
  })

  test('is no longer one if the operator corrects the delivery, and is again if it is delivered once more', async () => {
    const { store, id } = await crossed()
    await receive(store, entry(status(id, 'ready', 2)))
    expect(await store.toVerify()).toEqual([])
    expect(await store.resolveOrder(id, 'kept')).toBe(false)
    expect(await stockOf(store)).toBe(30)
    await receive(store, entry(status(id, 'delivered', 3)))
    expect(await store.toVerify()).toHaveLength(1)
  })

  test('what has been said of the money stays, whatever the operator does next', async () => {
    const { store, id, order } = await crossed()
    await store.resolveOrder(id, 'kept')
    for (const [index, next] of (['ready', 'delivered'] as const).entries()) {
      await receive(store, entry(status(id, next, index + 2)))
      expect((await order()).cancellation).toMatchObject({ money: 'kept' })
      expect(await store.toVerify()).toEqual([])
      expect(await stockOf(store)).toBe(25)
    }
  })

  test('is told of every evening, and listed first among the cancelled ones', () => {
    const order = (number: number, eveningId: string, status: OrderStatus, at: number | null, money: Money | null = null): Order => ({
      id: String(number), eveningId, number, customer: 'Mario', note: null, lines: [], confirmedAt: number, receivedAt: null, status, statusAt: number,
      cancellation: at === null ? null : { at, reason: null, restock: false, money, seen: false }, arrival: null,
    })
    const orders = [
      order(1, 'before', 'delivered', 1), order(2, 'before', 'delivered', 2, 'kept'), order(3, 'before', 'ready', 3), order(4, 'tonight', 'new', 4),
      order(5, 'tonight', 'delivered', 5, 'refunded'), order(6, 'tonight', 'delivered', null), order(7, 'tonight', 'ready', null), order(8, 'tonight', 'delivered', 0),
    ]
    const lists = byUrgency(ofEvening(orders, 'tonight'))
    const numbers = (list: Order[]) => list.map(({ number }) => number)
    expect([lists.open, lists.delivered, lists.cancelled].map(numbers)).toEqual([[7], [6], [1, 8, 5, 4]])
  })
})

describe('two cashiers offline', () => {
  test.each([true, false])('who cancel the same order with different choices end up with the one the server kept: %s', async (restock) => {
    const { db, store, id } = await openStand()
    const other = createDevice('cashier', createDatabase(), () => ++clock)
    await receive(other, ...list, ...(await db.queue.toArray()).map(entry))
    await store.cancelOrder(id, 'new', choice({ restock, reason: 'Mio' }))
    await other.cancelOrder(id, 'new', choice({ restock: !restock, reason: 'Altro' }))
    const [, , mine] = await db.queue.toArray()

    for (const device of [store, other]) {
      await receive(device, entry(mine))
      expect((await device.orders())[0]!.cancellation).toMatchObject({ restock, reason: 'Mio' })
      expect(await stockOf(device)).toBe(restock ? 30 : 25)
      expect(await device.queued()).toBe(0)
    }
  })

  test('who say different things of the money end up with what the server kept', async () => {
    const { db, store, id } = await openStand()
    const other = createDevice('cashier', createDatabase(), () => ++clock)
    await store.cancelOrder(id, 'new', choice({ restock: true }))
    const delivered = entry(status(id, 'delivered', 1))
    await receive(other, ...list, ...(await db.queue.toArray()).map(entry), delivered)
    await receive(store, delivered)
    await store.resolveOrder(id, 'kept')
    await other.resolveOrder(id, 'refunded')
    const mine = (await db.queue.toArray()).at(-1)

    for (const device of [store, other]) {
      await receive(device, entry(mine))
      expect((await device.orders())[0]!.cancellation).toMatchObject({ money: 'kept' })
      expect(await stockOf(device)).toBe(25)
    }
  })
})

test.each(Array.from({ length: 30 }, (_, seed) => seed))('whatever this device has done before the server tells its version, the stock is that of what counts: #%i', async (seed) => {
  let state = seed + 1
  const random = (max: number) => (state = (state * 48_271) % 2_147_483_647) % max
  const shuffled = <T>(items: T[]) => items.map((item) => [random(1e6), item] as const).sort(([a], [b]) => a - b).map(([, item]) => item)
  const store = createDevice('cashier', createDatabase(), () => ++clock)
  await receive(store, ...list)

  let expected = 30
  const operations: Operation[] = []
  const mine: (() => Promise<unknown>)[] = []
  for (let i = 0; i < 5; i++) {
    const id = uuid()
    const quantity = 1 + random(5)
    const [cancelled, restock, resolved, delivered] = [random(4) > 0, random(4) > 0, random(2) > 0, random(2) > 0]
    operations.push(sale(id, quantity, i + 1), status(id, delivered ? 'delivered' : 'ready', 1 + random(3)))
    if (cancelled) operations.push(cancel(id, { restock }))
    if (resolved) operations.push(resolve(id, 'kept'))
    expected -= cancelled && restock && !resolved ? 0 : quantity
    mine.push(async () => {
      const seen = (await store.orders()).find((order) => order.id === id)?.status
      // Whatever it says, if the server has another version that one counts. An order nobody else has cancelled is left alone.
      if (seen && cancelled) await store.cancelOrder(id, seen, choice({ restock: random(2) > 0, money: 'kept' }))
      if (resolved) await store.resolveOrder(id, 'refunded')
    })
  }
  const all = shuffled([...operations, ...operations])
  for (let at = 0; at < all.length; at += 7) {
    await receive(store, ...all.slice(at, at + 7).map(entry))
    await mine[random(mine.length)]!()
  }
  // As the server does in the end: one version of each, the first it got.
  await receive(store, ...operations.map(entry))
  expect(await stockOf(store)).toBe(expected)
})

describe('the operator', () => {
  async function openKitchen(...more: Operation[]) {
    const db = createDatabase()
    const store = createDevice('operator', db, () => ++clock)
    const id = uuid()
    const create = sale(id, 2)
    await receive(store, entry(create), ...more.map(entry))
    const seen = async (from = store) => (await from.orders())[0]!.cancellation?.seen
    return { db, store, id, create, seen }
  }

  test('has to say to have seen it, once, also after closing the app and after everything has been received again', async () => {
    const { db, store, id, create, seen } = await openKitchen()
    await receive(store, entry(cancel(id, { restock: false })))
    expect(await seen()).toBe(false)
    expect(await seen(createDevice('operator', db))).toBe(false)
    const before = await store.queued()
    await store.seeCancellation(id)
    // It is no operation: only this device knows.
    expect(await store.queued()).toBe(before)
    expect(await seen(createDevice('operator', db))).toBe(true)

    await receive(store, entry(status(id, 'delivered', 1)), entry(cancel(id, { restock: true })))
    expect(await seen()).toBe(true)
    await openApp(createServer({ status: 409 }, news(4, [...list, entry(create), entry(cancel(id, { restock: false }))])), store).idleFor(3000)
    expect(await seen()).toBe(true)
  })

  describe('on a device that has never received anything', () => {
    const [before, tonight] = [uuid(), uuid()]
    const evening = (id: string) => operation(id, 'evening.open', 'cashier', { first_number: 1 })
    const [opened, openedTonight] = [evening(before), evening(tonight)]
    const saleIn = (eveningId: string, number: number) =>
      operation(uuid(), 'order.create', 'cashier', { evening_id: eveningId, number, customer: 'Mario', lines: [{ product_id: 1, name: 'Salamella', price_cents: 550, quantity: 1 }] })
    const cancelled = (order: Operation) => cancel(order.id, { restock: false })
    /** The numbers of the cancelled orders the operator still has to see. */
    const told = async (store: LocalStore) => (await store.orders()).filter(({ cancellation }) => cancellation && !cancellation.seen).map(({ number }) => number)
    const page = (from: number, operations: Operation[], more = false) => ({ entries: operations.map(entry), cursor: from + operations.length, more }) as unknown as SyncPage

    test('those of the past evenings count as seen, also over more pages, and those of this one do not', async () => {
      const [old, mine] = [saleIn(before, 1), saleIn(tonight, 2)]
      const store = createDevice('operator')
      await store.applyPage(0, page(0, [opened, old, cancelled(old)], true), 1000)
      await store.applyPage(3, page(3, [openedTonight, mine, cancelled(mine)]), 9000)
      expect(await told(store)).toEqual([2])
    })

    test('also if it has to start over before the end, as after a restored backup', async () => {
      const [old, mine] = [saleIn(before, 1), saleIn(tonight, 2)]
      const store = createDevice('operator')
      await store.applyPage(0, page(0, [opened, old], true), 1000)
      await store.doubtServer()
      await store.rebuild(2, page(0, [opened, openedTonight, old, mine, cancelled(old), cancelled(mine)]), 5000)
      // Without a price list nothing of the page is saved.
      expect(await store.orders()).toHaveLength(1)
      const whole = page(0, [opened, openedTonight, old, mine, cancelled(old), cancelled(mine)])
      await store.rebuild(2, { ...whole, entries: [...readSyncPage(news(2, list).data, 0)!.entries, ...whole.entries] }, 6000)
      expect(await told(store)).toEqual([2])
    })

    test('one cancelled later is told, whatever its evening', async () => {
      const old = saleIn(before, 1)
      const store = createDevice('operator')
      await receive(store, ...[opened, old, openedTonight].map(entry))
      await receive(store, entry(cancelled(old)))
      expect(await told(store)).toEqual([1])
      await receive(store)
      expect(await told(store)).toEqual([1])
    })

    test.each<[string, () => Operation[]]>([
      ['no evening is known', () => []],
      ['the evening of the order is not known', () => [openedTonight]],
      ['it is the only one', () => [opened]],
    ])('in doubt they are told: %s', async (_case, evenings) => {
      const old = saleIn(before, 1)
      const store = createDevice('operator')
      await receive(store, ...[...evenings(), old, cancelled(old)].map(entry))
      expect(await told(store)).toEqual([1])
    })

    test('if it was interrupted for long, or the operator has already worked on the order, they are told', async () => {
      const old = saleIn(before, 1)
      const late = createDevice('operator')
      await late.applyPage(0, page(0, [opened, old], true), 1000)
      await late.applyPage(2, page(2, [openedTonight, cancelled(old)]), 62_000)
      expect(await told(late)).toEqual([1])

      const worked = createDevice('operator')
      await worked.applyPage(0, page(0, [opened, old], true), 1000)
      await worked.moveOrder(old.id, 'new', 'preparing')
      await worked.applyPage(2, page(2, [openedTonight, cancelled(old)]), 2000)
      expect(await told(worked)).toEqual([1])
    })
  })

  test('a tap meant for an order to prepare does not move one just cancelled', async () => {
    const { store, id } = await openKitchen()
    await receive(store, entry(cancel(id, { restock: false })))
    await store.moveOrder(id, 'new', 'preparing')
    expect((await store.orders())[0]!.status).toBe('new')
    // But they can say that it has been handed over, and take it back.
    await store.moveOrder(id, 'new', 'delivered', true)
    expect(isToVerify((await store.orders())[0]!)).toBe(true)
    await store.undoMove((await store.lastMove())!.id)
    expect((await store.orders())[0]!.status).toBe('new')
  })
})

describe('putting the products back in stock', () => {
  const here: OperatorContact = { state: 'here', seenAt: 0, ago: 0 }
  const away: OperatorContact = { state: 'away', seenAt: 0, ago: 20_000 }
  const unsteady: OperatorContact = { state: 'unsteady', seenAt: 0, ago: 0 }

  test.each<[string, OrderStatus, Delivery, SyncStatus, OperatorContact, boolean, string]>([
    ['nobody has started, for sure', 'new', 'received', 'online', here, true, 'non ha ancora iniziato'],
    ['being prepared', 'preparing', 'received', 'online', here, false, 'sta già preparando'],
    ['ready, whatever the network', 'ready', 'received', 'offline', { state: 'unknown' }, false, 'già pronto'],
    ['without network', 'new', 'received', 'offline', here, false, 'senza rete'],
    ['before the first answer', 'new', 'received', 'waiting', here, false, 'senza sincronizzazione'],
    ['the server has a problem', 'new', 'received', 'failing', here, false, 'senza sincronizzazione'],
    ['the operator is away', 'new', 'received', 'online', away, false, 'non è collegato'],
    ['the operator comes and goes', 'new', 'received', 'online', unsteady, false, 'non è collegato'],
    ['nobody says whether the operator is there', 'new', 'received', 'online', { state: 'unknown' }, false, 'non è collegato'],
    ['the operator has not got it yet', 'new', 'server', 'online', here, false, 'ricevuto'],
    ['still in the queue', 'new', 'queued', 'online', here, false, 'ricevuto'],
    ['refused, so told aloud', 'new', 'refused', 'online', here, false, 'ricevuto'],
  ])('%s', (_case, status, delivery, sync, operator, restock, why) => {
    expect(adviseRestock({ status, delivery }, sync, operator)).toEqual({ restock, why: expect.stringContaining(why) })
  })
})

test('after an update everything already on the device is still there, and the cancellations left out are received', async () => {
  const options = { indexedDB: new IDBFactory(), IDBKeyRange }
  const old = new Dexie('comanda', options)
  old.version(1).stores({ categories: 'id', products: 'id', queue: '++', meta: '' })
  old.version(2).stores({ evenings: 'id', orders: 'id, evening, unconfirmed', queue: '++, id', refused: 'id' })
  old.version(5).stores({ movements: 'id, productId' })
  old.version(6).stores({ productStates: 'id', movements: 'id, productId, operation.at' })
  const create = mergeCases[0]!.operations[1] as Operation & { type: 'order.create' }
  const moved = status(create.id, 'preparing', 1)
  const load = operation(uuid(), 'stock.movement', 'operator', { product_id: 1, kind: 'load', quantity: 10, sequence: 1 }) as Operation & { type: 'stock.movement' }
  await old.table('orders').add({ id: create.id, create, status: moved })
  await old.table('movements').bulkAdd([...movementsOf({ id: create.id, create }), { id: load.id, productId: 1, quantity: 10, operation: load }])
  await old.table('productStates').add({ id: 1, last: load })
  await old.table('queue').add(moved)
  await old.table('products').add({ id: 1, categoryId: 1, name: 'Salamella', priceCents: 550, position: 1, active: true, initialQuantity: 30, lowStockThreshold: 0 })
  await old.table('categories').add({ id: 1, name: 'Panini', position: 1, active: true })
  await old.table('meta').put({ cursor: 5, syncedAt: 5 }, 'sync')
  old.close()

  const store = createDevice('operator', openDatabase(options))
  expect(await stockOf(store)).toBe(38)
  expect(await store.pending(10)).toEqual([moved])
  expect((await store.orders())[0]).toMatchObject({ status: 'preparing', cancellation: null })
  const missed = entry(cancel(create.id, { restock: true }))
  const server = createServer(({ cursor }) => (cursor > 5 ? { status: 409 } : news(5)), ({ operations = [] }) =>
    news(9, [...list, entry(create), entry(load), missed, ...operations.map(entry)]),
  )
  await openApp(server, store).idleFor(3000)
  expect(server.cursors.slice(0, 2)).toEqual([Number.MAX_SAFE_INTEGER, 0])
  expect((await store.orders())[0]).toMatchObject({ status: 'preparing', cancellation: { restock: true, seen: false } })
  expect(await stockOf(store)).toBe(40)
})

test('after the server has gone back in time, the cancellation and the outcome are sent again', async () => {
  const { store, id } = await openStand()
  await store.cancelOrder(id, 'new', choice({ restock: true }))
  await receive(store, entry(status(id, 'delivered', 1)))
  await store.resolveOrder(id, 'kept')
  await openApp(createServer(), store).idleFor(3000)
  expect(await store.queued()).toBe(0)
  const server = createServer({ status: 409 }, news(2, list))
  await openApp(server, store).idleFor(3000)
  expect(server.sent.flat().map(({ type }) => type)).toEqual(['evening.open', 'order.create', 'order.cancel', 'order.resolve'])
})
