import { Dexie } from 'dexie'
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb'
import { describe, expect, test } from 'vitest'
import mergeCases from '../../shared/merge-cases.json'
import stockCases from '../../shared/stock-cases.json'
import { openDatabase, type LocalStore } from './local-store'
import type { Operation, ProductStatus } from './operations'
import { availability, notEnough } from './stock'
import { category, createDatabase, createDevice, createServer, news, openApp, product } from './sync-fakes'

type Entry = { type: string; data: unknown }
const entry = (data: unknown): Entry => ({ type: 'operation', data })
const uuid = () => crypto.randomUUID() as string
const limited = (quantity: number | null, threshold = 0, id = 1) =>
  product(id, `P${id}`, 100, { initial_quantity: quantity, low_stock_threshold: threshold })
/** As the server wrote them before products had a quantity. */
const oldList = [category(1, 'Bibite'), product(1, 'P1'), product(2, 'P2')]

/** The stock of each product on sale, null for what is unlimited. */
const stockOf = async (store: LocalStore) =>
  Object.fromEntries((await store.priceList()).flatMap(({ products }) => products.map(({ id, stock }) => [id, stock && stock.quantity])))

/** Receives the entries one page at a time. */
async function receive(store: LocalStore, entries: Entry[], from = 0) {
  const pages = entries.map((item, index) => news(from + index + 1, [item], index + 1 < entries.length))
  const app = openApp(createServer(...pages), store)
  await app.idleFor(3000)
  app.sync.stop()
}

async function openStand(...entries: Entry[]) {
  const db = createDatabase()
  const store = createDevice('cashier', db)
  await receive(store, [...oldList, ...entries])
  await store.openEvening(1)
  const sell = async (quantity: number, id = uuid()) => {
    const lines = [{ productId: 1, name: 'P1', priceCents: 100, quantity }]
    await store.confirmOrder({ id, number: 1, customer: 'Mario', note: '', lines })
  }
  return { db, store, sell }
}

/** Every way the operations can arrive among the changes of the admin, which are always in the same order. */
function arrivals<T>(settings: T[], operations: T[]): T[][] {
  const [setting, ...rest] = settings
  const next = operations.flatMap((item, index) => arrivals(settings, operations.toSpliced(index, 1)).map((others) => [item, ...others]))
  if (setting !== undefined) next.push(...arrivals(rest, operations).map((others) => [setting, ...others]))
  return next.length > 0 ? next : [[]]
}

describe('the stock', () => {
  test.each(stockCases)('$name: is the same as on the server, in every order of arrival', async ({ settings, operations, expected }) => {
    const changes = settings.map(({ product_id, initial_quantity }) => limited(initial_quantity, 0, product_id))
    for (const arrival of arrivals<Entry>(changes, operations.map(entry))) {
      const db = createDatabase()
      const store = createDevice('cashier', db)
      await receive(store, [...oldList, ...arrival])

      expect(await stockOf(store)).toEqual(expected.stock)
      const movements = (await db.movements.orderBy('id').toArray()).flatMap(({ id, orderId, productId, quantity }) =>
        orderId ? { id, order_id: orderId, product_id: productId, quantity } : [],
      )
      expect(movements).toEqual(expected.movements)
      const states: Record<string, object> = 'states' in expected ? expected.states! : {}
      for (const { id, status, expected } of (await store.priceList())[0]!.products) {
        expect({ status, expected }).toEqual(states[id] ?? { status: 'available', expected: null })
      }
    }
  })

  test('goes down at once with a sale made offline, and only once when the server sends it back', async () => {
    const { db, store, sell } = await openStand(limited(10))
    await sell(3)
    expect(await stockOf(store)).toEqual({ 1: 7, 2: null })

    const [, order] = await db.queue.toArray()
    await receive(store, [entry(order), entry(order)], 10)
    expect(await stockOf(store)).toEqual({ 1: 7, 2: null })
  })

  test('counts only the version of an order that the server has', async () => {
    const { db, store, sell } = await openStand(limited(10), limited(10, 0, 2))
    await sell(3)
    const [, order] = await db.queue.toArray()
    const original = structuredClone(order!) as Extract<Operation, { type: 'order.create' }>
    original.data.lines = [{ ...original.data.lines[0]!, product_id: 2, quantity: 1 }]

    await receive(store, [entry(original)], 10)
    expect(await stockOf(store)).toEqual({ 1: 10, 2: 9 })
  })

  test('is the same after everything has been received again', async () => {
    const { db, store, sell } = await openStand(limited(10))
    await sell(3)
    const sent = (await db.queue.toArray()).map(entry)
    const all = news(9, [...oldList, limited(10), ...sent])
    const { idleFor } = openApp(createServer({ status: 409 }, all), store)
    await idleFor(3000)
    expect(await stockOf(store)).toEqual({ 1: 7, 2: null })
  })

  test('is not touched when the order cannot be saved', async () => {
    const { db, store, sell } = await openStand(limited(10))
    db.queue.hook('creating', () => {
      throw new Error('QuotaExceeded')
    })
    await expect(sell(3)).rejects.toThrow()
    expect(await stockOf(store)).toEqual({ 1: 10, 2: null })
  })
})

test('after an update the orders already on the device count, and the quantities the previous app dropped are received again', async () => {
  const options = { indexedDB: new IDBFactory(), IDBKeyRange }
  const old = new Dexie('comanda', options)
  old.version(1).stores({ categories: 'id', products: 'id', queue: '++', meta: '' })
  old.version(2).stores({ evenings: 'id', orders: 'id, evening, unconfirmed', queue: '++, id', refused: 'id' })
  old.version(4)
  const [, create] = mergeCases[0]!.operations as Operation[]
  await old.table('orders').bulkAdd([{ id: create!.id, create, seen: true }, { id: uuid(), received: {} }])
  await old.table('queue').add(create)
  await old.table('products').add({ id: 1, categoryId: 1, name: 'Acqua', priceCents: 100, position: 1, active: true })
  await old.table('categories').add({ id: 1, name: 'Bibite', position: 1, active: true })
  await old.table('meta').put({ cursor: 5, syncedAt: 5 }, 'sync')
  old.close()

  const store = createDevice('cashier', openDatabase(options))
  // Unlimited, as before, until the server says otherwise.
  expect(await stockOf(store)).toEqual({ 1: null })
  expect(await store.pending(10)).toEqual([create])
  const server = createServer(({ cursor }) => (cursor > 5 ? { status: 409 } : news(5)), ({ operations = [] }) =>
    news(6, [category(1, 'Bibite'), limited(10), ...operations.map(entry)]),
  )
  await openApp(server, store).idleFor(3000)
  expect(server.cursors).toEqual([Number.MAX_SAFE_INTEGER, 0])
  // Two in the order.
  expect(await stockOf(store)).toEqual({ 1: 8 })
})

describe('what the cashier sees', () => {
  test.each([
    ['unlimited', null, 500, { state: 'unlimited' }],
    ['plenty', { quantity: 30, threshold: 5 }, 0, { state: 'available', left: 30 }],
    ['at the threshold', { quantity: 5, threshold: 5 }, 0, { state: 'available', left: 5 }],
    ['under the threshold', { quantity: 4, threshold: 5 }, 0, { state: 'low', left: 4 }],
    ['under the threshold with what is in the cart', { quantity: 6, threshold: 5 }, 2, { state: 'low', left: 4 }],
    ['none left', { quantity: 0, threshold: 5 }, 0, { state: 'sold-out', left: 0 }],
    ['all in the cart', { quantity: 3, threshold: 0 }, 3, { state: 'sold-out', left: 0 }],
    ['sold more than there were', { quantity: -2, threshold: 0 }, 1, { state: 'sold-out', left: -3 }],
  ])('%s', (_case, stock, inCart, expected) => {
    expect(availability({ stock, status: 'available' }, inCart)).toEqual(expected)
    // More on the way change nothing: what there is can be sold.
    expect(availability({ stock, status: 'reworking' }, inCart)).toEqual(expected)
  })

  test.each([
    ['unlimited', null, 0],
    ['plenty', { quantity: 30, threshold: 5 }, 0],
    ['sold more than there were', { quantity: -2, threshold: 0 }, -2],
  ])('marked as sold out by the operator, it can only be sold by forcing: %s', (_case, stock, left) => {
    expect(availability({ stock, status: 'sold_out' }, 0)).toEqual({ state: 'sold-out', left })
  })

  test('the cart tells which products are not enough', () => {
    const line = (productId: number, quantity: number) => ({ productId, name: `P${productId}`, priceCents: 100, quantity })
    const stock = (id: number, quantity: number | null, status: ProductStatus = 'available', expected: number | null = null) => ({
      id, categoryId: 1, name: `P${id}`, priceCents: 100, position: id, active: true, status, expected,
      stock: quantity === null ? null : { quantity, threshold: 0 },
    })
    const products = [
      stock(1, 2), stock(2, 2), stock(3, null), stock(4, -1), stock(5, -1),
      stock(6, 50, 'sold_out'), stock(7, null, 'sold_out'), stock(8, 1, 'reworking', 30), stock(9, 5, 'reworking'), stock(10, null, 'reworking'),
    ]
    const lines = [line(1, 2), line(2, 3), line(3, 99), line(4, 1), line(5, 0), line(6, 1), line(7, 2), line(8, 2), line(9, 5), line(10, 9)]
    const available = { status: 'available', expected: null }
    const soldOut = { status: 'sold_out', expected: null }
    expect(notEnough(lines, [{ id: 1, name: 'Bibite', position: 1, active: true, products }])).toEqual([
      { productId: 2, name: 'P2', wanted: 3, left: 2, state: available },
      { productId: 4, name: 'P4', wanted: 1, left: 0, state: available },
      { productId: 6, name: 'P6', wanted: 1, left: 0, state: soldOut },
      { productId: 7, name: 'P7', wanted: 2, left: 0, state: soldOut },
      { productId: 8, name: 'P8', wanted: 2, left: 1, state: { status: 'reworking', expected: 30 } },
    ])
  })
})
