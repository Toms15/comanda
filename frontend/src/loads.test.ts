import { Dexie } from 'dexie'
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb'
import { describe, expect, test } from 'vitest'
import correctionCases from '../../shared/correction-cases.json'
import mergeCases from '../../shared/merge-cases.json'
import { openDatabase, type LocalStore } from './local-store'
import { OPERATION_TYPES, type Operation } from './operations'
import { changesOf, movementsOf } from './stock'
import type { SyncRequest } from './sync'
import { category, createDatabase, createDevice, createServer, news, openApp, product } from './sync-fakes'
import { nameUuid } from './uuid'

const entry = (data: unknown) => ({ type: 'operation', data })
const uuid = () => crypto.randomUUID() as string
const START = Date.UTC(2026, 7, 14, 18)
/** Two products: 5 pieces of the first, the second unlimited. */
const list = [category(1, 'Panini'), product(1, 'Salamella', 550, { initial_quantity: 5 }), product(2, 'Acqua')]

async function receive(store: LocalStore, from: number, ...entries: unknown[]) {
  const app = openApp(createServer(news(from + entries.length, entries)), store)
  await app.idleFor(3000)
  app.sync.stop()
}

/** An operator's device with the price list. */
async function openKitchen() {
  const db = createDatabase()
  let time = START
  const store = createDevice('operator', db, () => ++time)
  await receive(store, 0, ...list)
  const shown = async (id = 1) => {
    const { stock, status, expected } = (await store.priceList())[0]!.products.find((item) => item.id === id)!
    return [stock && stock.quantity, status, expected]
  }
  const queued = async () => (await db.queue.toArray()).map(({ type, data }) => ({ type, ...data }))
  return { db, store, shown, queued }
}

/** As another device of the operator would have made it. */
const said = (type: 'stock.movement' | 'product.status', data: object, at = START + 1000) => ({
  id: uuid(), type, author: 'operator', device: uuid(), at, data: { product_id: 1, ...data },
})

describe('a load', () => {
  test('adds up at once on the device alone, and is queued', async () => {
    const { store, shown, queued } = await openKitchen()
    await store.loadStock(1, 30)
    await store.loadStock(1, 10)

    expect(await shown()).toEqual([45, 'available', null])
    expect(await queued()).toEqual([
      { type: 'stock.movement', product_id: 1, kind: 'load', quantity: 30, sequence: 1 },
      { type: 'stock.movement', product_id: 1, kind: 'load', quantity: 10, sequence: 2 },
    ])
  })

  test('puts back on sale what was being remade or sold out, and an older state cannot undo it', async () => {
    const { store, shown } = await openKitchen()
    await store.setProductStatus(1, 'reworking', 30)
    expect(await shown()).toEqual([5, 'reworking', 30])
    await store.loadStock(1, 30)
    expect(await shown()).toEqual([35, 'available', null])

    await receive(store, 3, entry(said('product.status', { status: 'sold_out', sequence: 1 })))
    expect(await shown()).toEqual([35, 'available', null])
  })

  test('counts once, however many times it is sent back, even if everything is received again', async () => {
    const { db, store, shown } = await openKitchen()
    await store.loadStock(1, 30)
    const [load] = await db.queue.toArray()
    await receive(store, 3, entry(load), entry(load))
    expect(await shown()).toEqual([35, 'available', null])

    const all = news(9, [...list, entry(load)])
    await openApp(createServer({ status: 409 }, all), store).idleFor(3000)
    expect(await shown()).toEqual([35, 'available', null])
  })

  test('if it cannot be queued, nothing changes', async () => {
    const { db, store, shown } = await openKitchen()
    await store.setProductStatus(1, 'reworking')
    db.queue.hook('creating', () => {
      throw new Error('QuotaExceeded')
    })
    await expect(store.loadStock(1, 30)).rejects.toThrow()
    expect(await shown()).toEqual([5, 'reworking', null])
    expect(await store.loads(1)).toEqual([])
  })

  test.each([0, -1, 1.5, 1000, NaN])('of %d pieces is not possible', async (quantity) => {
    const { store, queued } = await openKitchen()
    await expect(store.loadStock(1, quantity)).rejects.toThrow()
    expect(await queued()).toEqual([])
  })

  test('of an unlimited product counts from the day it is given a quantity', async () => {
    const { store, shown } = await openKitchen()
    await store.setProductStatus(2, 'sold_out')
    await store.loadStock(2, 30)
    expect(await shown(2)).toEqual([null, 'available', null])
    await receive(store, 3, product(2, 'Acqua', 100, { initial_quantity: 10 }))
    expect(await shown(2)).toEqual([40, 'available', null])
  })
})

describe('correcting a load', () => {
  test('adds the opposite movement, and keeps the load and the state as they were', async () => {
    const { store, shown, queued } = await openKitchen()
    await store.loadStock(1, 30)
    await store.setProductStatus(1, 'reworking', 10)
    const [load] = await store.loads(1)
    await store.correctLoad(load!.id, 30, 20)

    expect(await shown()).toEqual([25, 'reworking', 10])
    expect((await queued()).at(-1)).toEqual({ type: 'stock.movement', product_id: 1, kind: 'correction', quantity: -10, corrects: load!.id })
    expect(await store.loads(1)).toEqual([{ ...load, quantity: 30, actual: 20 }])
  })

  test('twice at the same moment, also from another tab, takes away once', async () => {
    const { db, store, shown } = await openKitchen()
    await store.loadStock(1, 30)
    const { id } = (await store.loads(1))[0]!
    const otherTab = createDevice('operator', db)
    const answers = await Promise.all([store.correctLoad(id, 30, 0), otherTab.correctLoad(id, 30, 0), store.correctLoad(id, 30, 20)])
    expect(answers).toEqual([{ saved: true, left: 0 }, { saved: false, left: 0 }, { saved: false, left: 0 }])
    expect(await shown()).toEqual([5, 'available', null])
  })

  test('can be done again, down to nothing and never below', async () => {
    const { store, shown } = await openKitchen()
    await store.loadStock(1, 30)
    const { id } = (await store.loads(1))[0]!
    await store.correctLoad(id, 30, 20)
    await expect(store.correctLoad(id, 20, 25)).rejects.toThrow()
    await store.correctLoad(id, 20, -5)
    await store.correctLoad(id, 20, 0)
    expect(await store.loads(1)).toMatchObject([{ quantity: 30, actual: 0 }])
    expect(await shown()).toEqual([5, 'available', null])
  })

  test('the loads are listed from the latest, each with its own corrections', async () => {
    const { store } = await openKitchen()
    await store.loadStock(1, 30)
    await store.loadStock(2, 7)
    await store.loadStock(1, 10)
    const [, first] = await store.loads(1)
    await store.correctLoad(first!.id, 30, 29)
    expect((await store.loads(1)).map(({ quantity, actual }) => [quantity, actual])).toEqual([[10, 10], [30, 29]])
    expect(await store.loads(2)).toHaveLength(1)
  })
})

describe('a load corrected on two devices', () => {
  test.each(correctionCases)('$name: the same everywhere, and nothing waits in the queue', async ({ offline, later, operations, expected }) => {
    // As the real one: it keeps the first version of each operation.
    const log: unknown[] = [...list, entry(operations[0])]
    const sent: Operation[] = []
    const reply = ({ cursor, operations: added = [] }: SyncRequest) => {
      sent.push(...added)
      for (const operation of added) if (!log.some((known) => (known as { data: { id: unknown } }).data.id === operation.id)) log.push(entry(operation))
      return news(log.length, log.slice(cursor))
    }
    const online = async (store: LocalStore) => {
      const app = openApp(createServer(...Array(8).fill(reply)), store)
      await app.idleFor(3000)
      app.sync.stop()
    }
    const stores = [createDevice('operator'), createDevice('operator')]
    const correct = async (store: LocalStore, steps: number[][]) => {
      for (const [from, to] of steps) expect(await store.correctLoad(operations[0]!.id, from!, to!)).toEqual({ saved: true, left: to })
    }
    for (const store of stores) await online(store)
    for (const [index, store] of stores.entries()) await correct(store, offline[index]!)
    for (const store of stores) await online(store)
    await correct(stores[1]!, later)
    for (const store of [...stores].reverse()) await online(store)

    expect(sent.map(({ id, data }) => ({ id, data }))).toEqual(operations.slice(1).map(({ id, data }) => ({ id, data })))
    for (const store of stores) {
      expect((await store.loads(1))[0]!.actual).toBe(expected.left)
      expect((await store.priceList())[0]!.products[0]!.stock!.quantity).toBe(5 + expected.left)
      expect([await store.queued(), await store.refused()]).toEqual([0, 0])
    }
  })

  test('one that comes back to a quantity already corrected elsewhere can still be corrected', async () => {
    const { store, shown } = await openKitchen()
    const load = said('stock.movement', { kind: 'load', quantity: 30, sequence: 1 })
    const correction = (from: number, quantity: number) => ({
      ...said('stock.movement', { kind: 'correction', quantity, corrects: load.id }), id: nameUuid(load.id, `correction:${from}`),
    })
    // The other device had corrected from 30 to 25, then from 25 to 24: of the first, the server has kept another version.
    await receive(store, 3, entry(load), entry(correction(30, -4)), entry(correction(25, -1)))
    expect(await store.correctLoad(load.id, 25, 20)).toEqual({ saved: true, left: 20 })
    expect(await shown()).toEqual([25, 'available', null])
  })
})

describe('the state of a product', () => {
  test('said twice is sent once, but a new expected quantity is told', async () => {
    const { store, shown, queued } = await openKitchen()
    await Promise.all([store.setProductStatus(1, 'reworking'), store.setProductStatus(1, 'reworking')])
    await store.setProductStatus(1, 'reworking', 20)
    await store.setProductStatus(1, 'sold_out')
    await store.setProductStatus(1, 'available')

    expect(await shown()).toEqual([5, 'available', null])
    expect(await queued()).toEqual([
      { type: 'product.status', product_id: 1, status: 'reworking', sequence: 1 },
      { type: 'product.status', product_id: 1, status: 'reworking', sequence: 2, expected: 20 },
      { type: 'product.status', product_id: 1, status: 'sold_out', sequence: 3 },
      { type: 'product.status', product_id: 1, status: 'available', sequence: 4 },
    ])
  })

  test('goes on from the highest sequence, whoever used it', async () => {
    const { store, queued } = await openKitchen()
    await receive(store, 3, entry(said('stock.movement', { kind: 'load', quantity: 5, sequence: 7 })))
    await store.setProductStatus(1, 'reworking')
    expect((await queued()).at(-1)).toMatchObject({ sequence: 8 })
  })
})

test('after the server has gone back in time, loads, corrections and states are sent again', async () => {
  const { store, shown } = await openKitchen()
  await store.loadStock(1, 30)
  const [load] = await store.loads(1)
  await store.correctLoad(load!.id, 30, 20)
  await store.setProductStatus(1, 'reworking', 10)
  await store.loadStock(2, 5)
  await openApp(createServer(), store).idleFor(3000)
  expect(await store.queued()).toBe(0)

  const server = createServer({ status: 409 }, news(3, list))
  await openApp(server, store).idleFor(3000)
  expect(server.sent.flat().map(({ type, data }) => [type, 'quantity' in data ? data.quantity : null])).toEqual([
    ['stock.movement', 30], ['stock.movement', -10], ['product.status', null], ['stock.movement', 5],
  ])
  expect(await shown()).toEqual([25, 'reworking', 10])

  // What the other role has said is not this device's to send.
  const cashier = createDevice()
  await receive(cashier, 0, ...list, entry(said('stock.movement', { kind: 'load', quantity: 5, sequence: 1 })))
  const other = createServer({ status: 409 }, news(3, list))
  await openApp(other, cashier).idleFor(3000)
  expect(other.sent).toEqual([])
})

test('the server is told which operations this version understands', async () => {
  const types: unknown[] = []
  const server = createServer(({ types: sent }) => (types.push(sent), news(0)))
  await openApp(server).idleFor(3000)
  expect(types).toEqual([OPERATION_TYPES])
  expect(OPERATION_TYPES).toEqual(['evening.open', 'evening.close', 'evening.reopen', 'order.create', 'order.cancel', 'order.resolve', 'order.received', 'order.status', 'stock.movement', 'stock.adjustment', 'product.status'])
})

describe('the news for the cashier', () => {
  const load = (quantity: number, sequence: number, more: object = {}, at?: number) => said('stock.movement', { kind: 'load', quantity, sequence, ...more }, at)
  const state = (status: string, sequence: number, more: object = {}) => said('product.status', { status, sequence, ...more })
  const ids = async (store: LocalStore) => (await store.stockNews())?.items.map(({ id }) => id)

  async function openCashier() {
    const db = createDatabase()
    const store = createDevice('cashier', db)
    await receive(store, 0, ...list, entry(load(1, 1)))
    return { db, store }
  }

  test('are not what a new device finds, however many pages it takes', async () => {
    const store = createDevice()
    const app = openApp(createServer(news(3, list, true), news(4, [entry(load(30, 1))], true), news(5, [entry(load(10, 2))])), store)
    await app.idleFor(3000)
    expect(await store.stockNews()).toBeNull()
  })

  test('are all those that arrive, whatever the clock of the operator says, until they are seen', async () => {
    const { store } = await openCashier()
    const all = [load(30, 2, {}, 5), load(10, 1, { product_id: 2 }, 3), state('sold_out', 3)]
    await receive(store, 4, entry(all[0]), entry(all[1]))
    await receive(store, 6, entry(all[2]))
    expect(await ids(store)).toEqual(all.map(({ id }) => id))
    expect(await store.stockNews()).toMatchObject({ seen: false })

    // One more arrives while the screen is showing the others.
    const next = load(5, 4, {}, 1)
    await receive(store, 7, entry(next))
    await store.seeNews(all[2]!.id)
    expect(await ids(store)).toEqual([next.id])
    expect(await store.stockNews()).toMatchObject({ seen: false })
    await store.seeNews(next.id)
    expect(await store.stockNews()).toMatchObject({ seen: true, items: [{ id: next.id }] })

    // Then the seen ones make room.
    const last = state('reworking', 5, { expected: 20 })
    await receive(store, 8, entry(last))
    expect(await ids(store)).toEqual([last.id])
  })

  test('are not what comes back, nor an old state arriving late', async () => {
    const { store } = await openCashier()
    const first = load(30, 5)
    await receive(store, 4, entry(first))
    await store.seeNews(first.id)
    await receive(store, 5, entry(first), entry(state('sold_out', 2)))
    expect(await store.stockNews()).toMatchObject({ seen: true, items: [{ id: first.id }] })
  })

  test('do not come back when everything is received again', async () => {
    const { store } = await openCashier()
    const other = load(30, 5)
    const server = createServer({ status: 409 }, news(5, [...list, entry(other)]))
    await openApp(server, store).idleFor(3000)
    expect((await store.priceList())[0]!.products[0]!.stock!.quantity).toBe(36)
    expect(await store.stockNews()).toBeNull()
  })

  test('are summed up by product, the latest first', async () => {
    const { store } = await openCashier()
    const first = load(30, 2)
    const told = async (...said: unknown[]) => {
      const before = await store.syncState()
      await receive(store, before.cursor, ...said.map(entry))
      const { items } = (await store.stockNews())!
      const changes = changesOf(items, await store.priceList()).map(({ name, text }) => `${name}: ${text}`)
      await store.seeNews(items.at(-1)!.id)
      return changes
    }
    expect(await told(first)).toEqual(['Salamella: 30 pezzi pronti'])
    expect(await told(state('reworking', 3), load(10, 4), load(1, 1, { product_id: 2 }))).toEqual(['Acqua: 1 pezzo pronto', 'Salamella: 10 pezzi pronti'])
    expect(await told(load(20, 5), state('reworking', 6, { expected: 30 }))).toEqual(['Salamella: 20 pezzi pronti, in rifacimento, previsti 30'])
    expect(await told(said('stock.movement', { kind: 'correction', quantity: -10, corrects: first.id }))).toEqual(['Salamella: carico corretto, 10 in meno'])
    expect(await told(state('sold_out', 7))).toEqual(['Salamella: esaurito'])
    expect(await told(state('available', 8), load(5, 1, { product_id: 99 }))).toEqual(['Salamella: di nuovo disponibile'])
  })
})

test('a product put back on sale is marked as available only if there are pieces', () => {
  const told = (quantity: number | null) => {
    const stock = quantity === null ? null : { quantity, threshold: 0 }
    const item = { id: 1, categoryId: 1, name: 'Salamella', priceCents: 550, position: 1, active: true, stock, status: 'available' as const, expected: null }
    const list = [{ id: 1, name: 'Panini', position: 1, active: true, products: [item] }]
    return changesOf([{ id: 'a', productId: 1, kind: 'state', quantity: 0 }], list)[0]!.mark
  }
  expect([told(null), told(1), told(0), told(-1)]).toEqual(['Disponibile', 'Disponibile', null, null])
})

test('after an update everything already on the device is still there, and what the server left out is received', async () => {
  const options = { indexedDB: new IDBFactory(), IDBKeyRange }
  const old = new Dexie('comanda', options)
  old.version(1).stores({ categories: 'id', products: 'id', queue: '++', meta: '' })
  old.version(2).stores({ evenings: 'id', orders: 'id, evening, unconfirmed', queue: '++, id', refused: 'id' })
  old.version(5).stores({ movements: 'id, productId' })
  const create = mergeCases[0]!.operations[1] as Operation & { type: 'order.create' }
  await old.table('orders').add({ id: create.id, create })
  await old.table('movements').bulkAdd(movementsOf({ id: create.id, create }))
  await old.table('queue').add(create)
  await old.table('products').add({ id: 1, categoryId: 1, name: 'Salamella', priceCents: 550, position: 1, active: true, initialQuantity: 5, lowStockThreshold: 0 })
  await old.table('categories').add({ id: 1, name: 'Panini', position: 1, active: true })
  await old.table('meta').put({ cursor: 5, syncedAt: 5 }, 'sync')
  old.close()

  const store = createDevice('cashier', openDatabase(options))
  // Two in the order.
  const quantity = async () => (await store.priceList())[0]!.products[0]!.stock!.quantity
  expect(await quantity()).toBe(3)
  expect(await store.pending(10)).toEqual([create])
  const load = entry(said('stock.movement', { kind: 'load', quantity: 30, sequence: 1 }))
  const server = createServer(({ cursor }) => (cursor > 5 ? { status: 409 } : news(5)), ({ operations = [] }) => news(6, [...list, load, ...operations.map(entry)]))
  await openApp(server, store).idleFor(3000)
  expect(server.cursors).toEqual([Number.MAX_SAFE_INTEGER, 0])
  expect(await quantity()).toBe(33)
})
