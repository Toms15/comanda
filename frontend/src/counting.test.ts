import { Dexie } from 'dexie'
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb'
import { describe, expect, test } from 'vitest'
import adjustmentCases from '../../shared/adjustment-cases.json'
import { formatDifference, missingHere, missingOnServer, readCounted } from './counting'
import { openDatabase, type LocalStore } from './local-store'
import { adjustmentId, type Operation } from './operations'
import type { SyncRequest } from './sync'
import { category, createDatabase, createDevice, createServer, news, openApp, product } from './sync-fakes'

const entry = (data: unknown) => ({ type: 'operation', data })
const uuid = () => crypto.randomUUID() as string
const START = Date.UTC(2026, 7, 14, 18)
/** Two products: 10 pieces of the first, the second unlimited. */
const list = [category(1, 'Panini'), product(1, 'Salamella', 550, { initial_quantity: 10 }), product(2, 'Acqua')]

const said = (type: Operation['type'], author: string, data: object, id = uuid(), at = START + 1000) => entry({ id, type, author, device: uuid(), at, data })
const EVENING = uuid()
const open = (id = EVENING, at = START) => said('evening.open', 'cashier', { first_number: 1 }, id, at)
const change = (type: 'evening.close' | 'evening.reopen', sequence: number, evening_id = EVENING) => said(type, 'cashier', { evening_id, sequence })
const sale = (quantity: number, id = uuid(), evening_id = EVENING) =>
  said('order.create', 'cashier', { evening_id, number: 1, customer: 'Mario', lines: [{ product_id: 1, name: 'Salamella', price_cents: 550, quantity }] }, id)
const count = (quantity: number, sequence = 1, author = 'admin') =>
  said('stock.adjustment', author, { product_id: 1, quantity, sequence }, adjustmentId(1, sequence))

/** An operator's device that has received this after the price list, and goes on receiving. */
async function openKitchen(...entries: unknown[]) {
  const db = createDatabase()
  let time = START + 10_000
  const store = createDevice('operator', db, () => ++time)
  let cursor = 0
  const receive = async (...more: unknown[]) => {
    const app = openApp(createServer(news((cursor += more.length), more)), store)
    await app.idleFor(3000)
    app.sync.stop()
  }
  await receive(...list, ...entries)
  const shown = async () => {
    const { stock, status } = (await store.priceList())[0]!.products[0]!
    return [stock!.quantity, status]
  }
  return { db, store, shown, receive }
}

describe('a count', () => {
  test('registers the difference at once on the device alone, and leaves the state and the loads as they were', async () => {
    const { db, store, shown } = await openKitchen(open(), sale(2), change('evening.close', 1))
    await store.loadStock(1, 5)
    await store.setProductStatus(1, 'sold_out')
    expect(await store.countStock(1, 13, 11)).toBe('saved')

    expect(await shown()).toEqual([11, 'sold_out'])
    expect((await db.queue.toArray()).at(-1)).toMatchObject({
      id: adjustmentId(1, 1), type: 'stock.adjustment', author: 'operator', data: { product_id: 1, quantity: -2, sequence: 1 },
    })
    expect(await store.loads(1)).toMatchObject([{ quantity: 5, actual: 5, counted: true }])
    await store.loadStock(1, 3)
    expect((await store.loads(1)).map(({ counted }) => counted)).toEqual([false, true])
  })

  test('can be done again: that is how a mistake is corrected', async () => {
    const { store, shown, db } = await openKitchen()
    expect(await store.countStock(1, 10, 1)).toBe('saved')
    expect(await store.countStock(1, 1, 11)).toBe('saved')
    expect(await shown()).toEqual([11, 'available'])
    expect((await db.queue.toArray()).map(({ data }) => data)).toEqual([
      { product_id: 1, quantity: -9, sequence: 1 }, { product_id: 1, quantity: 10, sequence: 2 },
    ])
  })

  test('takes the sequence after the last one, however many there have been', async () => {
    const { db, store, shown } = await openKitchen()
    for (const counted of [9, 8, 7, 6, 5]) expect(await store.countStock(1, counted + 1, counted)).toBe('saved')
    expect((await db.queue.toArray()).map(({ data }) => (data as { sequence: number }).sequence)).toEqual([1, 2, 3, 4, 5])
    expect(await shown()).toEqual([5, 'available'])
  })

  test('saves nothing without a difference, or if the stock is not the one that was shown', async () => {
    const { store, shown, receive } = await openKitchen()
    expect(await store.countStock(1, 10, 10)).toBe('same')
    await receive(said('stock.movement', 'operator', { product_id: 1, kind: 'load', quantity: 5, sequence: 1 }))
    expect(await store.countStock(1, 10, 7)).toBe('changed')
    // It has no stock to compare with.
    expect(await store.countStock(2, 0, 7)).toBe('changed')
    expect(await store.queued()).toBe(0)
    expect(await shown()).toEqual([15, 'available'])
  })

  test('twice at the same moment, also from another tab, counts once', async () => {
    const { db, store, shown } = await openKitchen()
    const otherTab = createDevice('operator', db)
    expect(await Promise.all([store.countStock(1, 10, 7), otherTab.countStock(1, 10, 7), store.countStock(1, 10, 6)])).toEqual(['saved', 'changed', 'changed'])
    expect(await shown()).toEqual([7, 'available'])
    expect(await store.queued()).toBe(1)
  })

  test.each([-1, 1.5, NaN, 5_000_000])('of %d pieces is not possible', async (counted) => {
    const { store } = await openKitchen()
    await expect(store.countStock(1, 10, counted)).rejects.toThrow()
    expect(await store.queued()).toBe(0)
  })

  test('if it cannot be queued, nothing changes', async () => {
    const { db, store, shown } = await openKitchen()
    db.queue.hook('creating', () => {
      throw new Error('QuotaExceeded')
    })
    await expect(store.countStock(1, 10, 7)).rejects.toThrow()
    expect(await shown()).toEqual([10, 'available'])
  })

  test('a stock below zero comes back to what there is', async () => {
    const { store, shown } = await openKitchen(open(), sale(13), change('evening.close', 1))
    expect(await store.countStock(1, -3, 0)).toBe('saved')
    expect(await shown()).toEqual([0, 'available'])
  })
})

describe('is only for when every evening is closed', () => {
  const other = uuid()
  test.each<[string, unknown[], boolean]>([
    ['none has ever been opened', [], true],
    ['one is open', [open()], false],
    ['it is closed', [open(), change('evening.close', 1)], true],
    ['it is closed, and its opening has not arrived', [change('evening.close', 1)], true],
    ['it is open again', [open(), change('evening.close', 1), change('evening.reopen', 2)], false],
    ['one of two is still open', [open(), open(other, START + 5), change('evening.close', 1, other)], false],
    ['both are closed', [open(), open(other, START + 5), change('evening.close', 1, other), change('evening.close', 1)], true],
    ['one is known only from its orders', [open(), change('evening.close', 1), sale(1, uuid(), other)], false],
  ])('%s', async (_case, entries, closed) => {
    const { store, shown } = await openKitchen(...entries)
    const [stock] = await shown()
    expect((await store.counting(1)).closed).toBe(closed)
    expect(await store.countStock(1, stock as number, 20)).toBe(closed ? 'saved' : 'open')
    expect(await shown()).toEqual([closed ? 20 : stock, 'available'])
  })
})

test('between an evening and the next the stock goes on, and what arrives after the count still adds up', async () => {
  const late = uuid()
  const { store, shown, receive } = await openKitchen(open(), sale(4, late), change('evening.close', 1))
  await store.countStock(1, 6, 5)
  await receive(sale(2), said('stock.movement', 'operator', { product_id: 1, kind: 'load', quantity: 20, sequence: 9 }))
  expect(await shown()).toEqual([23, 'available'])
  const next = uuid()
  await receive(open(next, START + 50_000), sale(3, uuid(), next))
  expect(await shown()).toEqual([20, 'available'])
})

test('the pieces of the open orders are told, because they may still be there', async () => {
  const [delivered, ready] = [uuid(), uuid()]
  const status = (order_id: string, name: string) => said('order.status', 'operator', { order_id, status: name, sequence: 1 })
  const { store } = await openKitchen(open(), sale(4, delivered), sale(2, ready), sale(1), status(delivered, 'delivered'), status(ready, 'ready'))
  expect(await store.counting(1)).toEqual({ closed: false, undelivered: 3, doubtful: false })
  expect(await store.counting(2)).toMatchObject({ undelivered: 0 })
})

describe('the same product counted on two devices', () => {
  test.each(adjustmentCases)('$name: the same everywhere, and nothing waits in the queue', async ({ offline, later, operations, expected }) => {
    // As the real one: it keeps the first version of each operation.
    const log: unknown[] = [...list]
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
    const quantity = async (store: LocalStore) => (await store.priceList())[0]!.products[0]!.stock!.quantity
    const countAll = async (store: LocalStore, counts: number[]) => {
      for (const counted of counts) expect(await store.countStock(1, await quantity(store), counted)).toBe('saved')
    }
    const stores = [createDevice('operator'), createDevice('operator')]
    for (const store of stores) await online(store)
    for (const [index, store] of stores.entries()) await countAll(store, offline[index]!)
    for (const store of stores) await online(store)
    await countAll(stores[1]!, later)
    for (const store of [...stores].reverse()) await online(store)

    expect(sent.map(({ id, data }) => ({ id, data }))).toEqual(operations.map(({ id, data }) => ({ id, data })))
    for (const store of stores) {
      expect(await quantity(store)).toBe(expected.stock)
      expect([await store.queued(), await store.refused()]).toEqual([0, 0])
    }
  })

  test('when the admin has got there first, that count takes the place of the one made here', async () => {
    const { store, shown, receive } = await openKitchen()
    await store.countStock(1, 10, 6)
    await receive(count(-3))
    expect(await shown()).toEqual([7, 'available'])
    expect(await store.countStock(1, 7, 6)).toBe('saved')
    expect((await store.pending(10)).at(-1)!.id).toBe(adjustmentId(1, 2))
  })
})

test('the cashier has the new stock, and it is no news: nobody has loaded anything', async () => {
  const store = createDevice()
  const first = openApp(createServer(news(3, list)), store)
  await first.idleFor(3000)
  first.sync.stop()
  const app = openApp(createServer(news(4, [count(-3)])), store)
  await app.idleFor(3000)
  expect((await store.priceList())[0]!.products[0]!.stock!.quantity).toBe(7)
  expect(await store.stockNews()).toBeNull()
})

test('after the server has gone back in time the counts of the operator are sent again, and those of the admin are gone for everybody', async () => {
  const { store, shown, receive } = await openKitchen()
  await receive(count(-3))
  await store.countStock(1, 7, 5)
  await openApp(createServer(), store).idleFor(3000)
  expect(await store.queued()).toBe(0)

  const server = createServer({ status: 409 }, news(2, list))
  await openApp(server, store).idleFor(3000)
  expect(server.sent.flat().map(({ id }) => id)).toEqual([adjustmentId(1, 2)])
  expect(await shown()).toEqual([8, 'available'])
})

test('a count the previous app could not receive arrives after the update', async () => {
  const options = { indexedDB: new IDBFactory(), IDBKeyRange }
  const old = new Dexie('comanda', options)
  old.version(8).stores({ categories: 'id', products: 'id', queue: '++, id', meta: '', evenings: 'id', orders: 'id, evening, unconfirmed', refused: 'id', movements: 'id, productId, operation.at', productStates: 'id' })
  const waiting = (sale(1) as { data: Operation }).data
  await old.table('queue').add(waiting)
  await old.table('meta').put({ cursor: 4, syncedAt: 5 }, 'sync')
  old.close()

  const store = createDevice('cashier', openDatabase(options))
  expect(await store.pending(10)).toEqual([waiting])
  const server = createServer(({ cursor }) => (cursor > 4 ? { status: 409 } : news(4)), news(4, [...list, count(-3)]))
  await openApp(server, store).idleFor(3000)
  expect(server.cursors).toEqual([Number.MAX_SAFE_INTEGER, 0])
  expect((await store.priceList())[0]!.products[0]!.stock!.quantity).toBe(7)
})

describe('what may be missing', () => {
  const now = START + 3_600_000
  const here = { state: 'here', seenAt: now, ago: 0 } as const
  const away = { state: 'away', seenAt: START, ago: 3_600_000 } as const

  test('on a device is told from what is known, and nothing is said when there is no sign of it', () => {
    expect(missingHere('online', now, false, here, now)).toEqual([])
    expect(missingHere('online', now, false, { state: 'unknown' }, now)).toEqual([])
    expect(missingHere('online', now, false, away, now)).toEqual([expect.stringMatching(/^La cassa non è in contatto.*alle 20:00/)])
    expect(missingHere('online', now, false, { state: 'never' }, now)).toEqual([expect.stringContaining('non si è mai collegata')])
    expect(missingHere('online', now, false, { state: 'unsteady', seenAt: now, ago: 0 }, now)).toEqual([
      'La cassa si collega a tratti: può avere ordini o annullamenti non ancora arrivati.',
    ])
    // Without the server nobody knows of the cashier either.
    expect(missingHere('offline', START, false, here, now)).toEqual(['Senza rete. I dati della cassa risalgono alle 20:00.'])
    expect(missingHere('failing', null, false, here, now)).toEqual(['Senza sincronizzazione. I dati della cassa non sono mai arrivati.'])
    expect(missingHere('waiting', START, false, here, now)).toEqual([expect.stringMatching(/^Connessione in corso/)])
    expect(missingHere('online', now, true, here, now)).toEqual([expect.stringContaining('ricontrollando')])
  })

  test('on the server it is told of each of the two', () => {
    expect(missingOnServer(here, here, now)).toEqual([])
    expect(missingOnServer(away, { state: 'never' }, now)).toEqual([expect.stringMatching(/^La cassa/), expect.stringMatching(/^L'app dell'operatore/)])
  })
})

test('only a number of pieces is a count, and nothing left is one too', () => {
  expect(['0', ' 12 ', '99999', '100000', '-1', '1,5', '', 'x'].map(readCounted)).toEqual([0, 12, 99_999, null, null, null, null, null])
  expect([formatDifference(3), formatDifference(-3)]).toEqual(['+3', '−3'])
})
