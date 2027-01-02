import { describe, expect, test } from 'vitest'
import mergeCases from '../../shared/merge-cases.json'
import { NotAtWork } from './local-store'
import { cancelId, type Operation, type OrderCreate, type Queued } from './operations'
import { ofEvening } from './order-search'
import type { Role } from './session'
import type { SyncRequest } from './sync'
import { category, createDatabase, createDevice, createServer, news, openApp, product, type Reply } from './sync-fakes'

const [evening, example] = mergeCases[0]!.operations as [Operation, OrderCreate]
const order: OrderCreate = { ...example, generation: 2 }
const other: OrderCreate = { ...example, id: 'a0000000-0000-4000-8000-000000000002', data: { ...example.data, number: 42, customer: 'Ugo' } }
const fromQr = (operation: OrderCreate): Queued => ({ ...operation, via: 'qr' })
const entry = (data: unknown) => ({ type: 'operation', data })
const list = [category(1, 'Bibite'), product(1, 'Acqua', 100, { initial_quantity: 10 })]
const said = (type: string, author: string, id: string, data: object) => ({ ...example, id, type, author, data })
const cancelled = said('order.cancel', 'cashier', cancelId(order.id), { order_id: order.id, restock: true })

const KNOWS = ['order.create', 'order.received', 'order.status', 'order.create:qr']

function openOperator(role: Role = 'operator', db = createDatabase()) {
  const store = createDevice(role, db)
  const requests: SyncRequest[] = []
  /** Until it has nothing more to say. */
  const talk = async (...replies: Reply[]) => {
    const server = createServer(...replies)
    const app = openApp({ ...server, send: (body, signal) => (requests.push(body), server.send(body, signal)) }, store)
    await app.idleFor(3000)
    app.sync.stop()
    return server.sent.flat()
  }
  const queue = async () => (await db.queue.toArray()).map(({ type, via }) => (via ? `${type} ${via}` : type))
  const stock = async () => (await store.priceList())[0]?.products[0]?.stock?.quantity
  return { db, store, talk, queue, requests, stock }
}

describe('an order read from a QR', () => {
  test('can be worked on at once, on a device that knows neither its evening nor its products', async () => {
    const { store, queue, talk, requests } = openOperator()
    expect(await store.importOrder(order)).toMatchObject({ known: false, order: { id: order.id, number: 41, status: 'new', lines: [{ name: 'Acqua' }, { name: 'Salamella' }] } })
    await store.moveOrder(order.id, 'new', 'preparing')
    expect(await queue()).toEqual(['order.create qr', 'order.received', 'order.status'])
    // As the cashier has made it, and beside it where it comes from.
    const sent = await talk()
    expect(sent[0]).toEqual(fromQr(order))
    expect(requests[0]).toMatchObject({ role: 'operator', seat: { role: 'operator', queued: 3 } })
    expect(await queue()).toEqual([])
    expect((await store.orders())[0]).toMatchObject({ status: 'preparing', receivedAt: expect.any(Number) })
  })

  test('is one with the one from the server, whichever arrives first, and takes its products out of the stock once', async () => {
    const first = openOperator()
    await first.talk(news(2, list))
    await first.store.importOrder(order)
    expect(await first.stock()).toBe(8)
    await first.talk(news(4, [entry(evening), entry(order)]))

    const second = openOperator()
    await second.talk(news(4, [...list, entry(evening), entry(order)]))
    const sent = await second.queue()
    expect(await second.store.importOrder(order)).toMatchObject({ known: true, order: { number: 41 } })
    expect(await second.queue()).toEqual(sent)

    for (const { store, stock } of [first, second]) {
      expect(await stock()).toBe(8)
      expect(await store.orders()).toHaveLength(1)
      expect((await store.evening())?.id).toBe(evening.id)
    }
  })

  test('read twice, also at the same moment, is saved once', async () => {
    const { store, queue } = openOperator()
    const outcomes = await Promise.all([store.importOrder(order), store.importOrder(order)])
    expect(outcomes.map(({ known }) => known).sort()).toEqual([false, true])
    expect(await queue()).toEqual(['order.create qr', 'order.received'])
  })

  test('is to be found among the others, without the sound: who has just read it is there', async () => {
    const { store, talk } = openOperator()
    await talk(news(2, list))
    await store.importOrder(order)
    expect(await store.tellArrivals()).toEqual([])
    expect((await store.orders())[0]!.arrival).toBe('told')
    await store.seeArrivals([order.id])
    await talk(news(4, [entry(evening), entry(order)]))
    expect((await store.orders())[0]!.arrival).toBeNull()
  })

  test('already cancelled, or begun, by what had arrived before it says so', async () => {
    const { store, talk } = openOperator()
    const begun = said('order.status', 'operator', crypto.randomUUID(), { order_id: other.id, status: 'preparing', sequence: 1 })
    await talk(news(2, [entry(cancelled), entry(begun)]))
    expect(await store.importOrder(order)).toMatchObject({ known: false, order: { cancellation: { restock: true }, arrival: null } })
    expect(await store.importOrder(other)).toMatchObject({ known: false, order: { status: 'preparing', arrival: null } })
  })

  test('is saved only by the operator at work', async () => {
    const replaced = openOperator()
    await replaced.talk(news(2, list), ({ cursor }) => ({ data: { ...news(cursor).data, seat: { role: 'operator', active: false, generation: 1, since_ago: 0, seen_ago: 0, queued: 0 } } }))
    await replaced.talk(({ cursor }) => ({ data: { ...news(cursor).data, seat: { role: 'operator', active: false, generation: 1, since_ago: 0, seen_ago: 0, queued: 0 } } }))
    for (const { store, queue } of [replaced, openOperator('cashier')]) {
      await expect(store.importOrder(order)).rejects.toThrow(NotAtWork)
      expect(await store.orders()).toEqual([])
      expect(await queue()).toEqual([])
    }
  })
})

describe('until it is sent', () => {
  test('it belongs to the operator who read it: who leaves, or enters, has to deal with it', async () => {
    const { db, store } = openOperator()
    await store.importOrder(order)
    expect(await store.unsent()).toEqual({ queued: 2, refused: 0, doubtful: false })
    expect(await store.claims()).toEqual([{ role: 'operator', username: 'mario', count: 2 }])
    expect(await store.admit({ username: 'mario', role: 'operator' })).toBeNull()
    expect(await store.admit({ username: 'cassa', role: 'cashier' })).toHaveLength(1)
    // Never sent by somebody else, who has no reason to have it.
    expect(await createDevice('cashier', db).pending(10)).toEqual([])
  })

  test('it goes again from here if the server has lost it, before what was done with it', async () => {
    const { db, store, talk } = openOperator()
    await talk(news(2, list))
    await store.importOrder({ ...order, at: Date.now() + 3_600_000 })
    await store.moveOrder(order.id, 'new', 'ready')
    // Received from the server, and so up to the cashier.
    await talk(news(5, [entry(evening), entry(other)]))
    expect(await db.queue.count()).toBe(0)

    const sent = await talk({ status: 409 }, news(3, list))
    expect(sent.map(({ id, type }) => [type, id === order.id])).toEqual([['order.create', true], ['order.received', false], ['order.status', false], ['order.received', false]])
    expect((sent[0] as Queued).via).toBe('qr')
  })

  test('an older server refuses it: the rest goes on, and it goes again by itself once the server knows it', async () => {
    const { store, queue, talk } = openOperator()
    await store.importOrder(order)
    await store.moveOrder(order.id, 'new', 'preparing')
    const older: Reply = ({ operations = [], cursor }) => ({
      data: {
        ...news(cursor).data,
        accepted: operations.filter((operation) => !operation.via).map(({ id }) => id),
        refused: operations.filter((operation) => operation.via).map(({ id }) => ({ id, reason: 'role' })),
        types: KNOWS.slice(0, 3),
      },
    })
    await talk(older, older)
    expect(await queue()).toEqual([])
    expect(await store.refusedOperations()).toMatchObject([{ id: order.id, reason: 'role', order: { number: 41 } }])
    expect(await store.unsent()).toMatchObject({ refused: 1 })
    expect((await store.orders())[0]!.status).toBe('preparing')

    const sent = await talk(({ cursor }) => ({ data: { ...news(cursor).data, types: KNOWS } }))
    expect(sent).toEqual([fromQr(order)])
    expect(await store.refused()).toBe(0)
  })
})

test('sent again after a refusal, the order goes before what was done with it, also if the clock of the cashier is ahead', async () => {
  const { store, queue, talk } = openOperator()
  await store.importOrder({ ...order, at: Date.now() + 3_600_000 })
  await store.moveOrder(order.id, 'new', 'preparing')
  await talk(({ operations = [], cursor }) => ({ data: { ...news(cursor).data, accepted: [], refused: operations.map(({ id }) => ({ id, reason: 'malformed' })) } }))
  expect(await queue()).toEqual([])
  await store.retryRefused()
  expect(await queue()).toEqual(['order.create qr', 'order.received', 'order.status'])
})

describe('an evening whose opening has never arrived', () => {
  const lost: OrderCreate = { ...example, generation: undefined }
  delete lost.generation
  const delivered = said('order.status', 'operator', crypto.randomUUID(), { order_id: lost.id, status: 'delivered', sequence: 1 })
  const openCashier = async (...entries: unknown[]) => {
    const device = openOperator('cashier')
    await device.talk(news(2 + entries.length, [...list, ...entries.map(entry)]))
    return device
  }

  test('is told to the cashier, who can close it once: then the stock can be counted', async () => {
    const { store, queue } = await openCashier(lost)
    expect(await store.evening()).toBeNull()
    expect((await store.counting(1)).closed).toBe(false)
    expect(await store.missingEvening()).toEqual({ id: evening.id, orders: 1, open: 1 })
    // Something has arrived while they were reading.
    expect(await store.closeMissingEvening({ id: evening.id, orders: 2, open: 1 })).toBe(false)
    const seen = (await store.missingEvening())!
    expect(await Promise.all([store.closeMissingEvening(seen), store.closeMissingEvening(seen)])).toEqual([true, false])
    expect(await queue()).toEqual(['evening.close'])
    expect(await store.missingEvening()).toBeNull()
    expect((await store.counting(1)).closed).toBe(true)
    expect(await store.evening()).toBeNull()
  })

  test('once closed stays so when the opening arrives, and so do its orders', async () => {
    const { store, talk } = await openCashier(lost, delivered)
    await store.closeMissingEvening((await store.missingEvening())!)
    await talk(news(6, [entry(evening), entry({ ...other })]))
    expect(await store.evening()).toBeNull()
    expect(await store.closedEvening()).toMatchObject({ id: evening.id, orders: 2 })
    expect((await store.counting(1)).closed).toBe(true)
  })

  test('is not one whose opening is here, in whatever order they arrive, nor one while the data are being checked', async () => {
    const { store, talk, db } = await openCashier(lost)
    await db.meta.put('cashier', 'doubtful')
    expect(await store.missingEvening()).toBeNull()
    await db.meta.delete('doubtful')
    await talk(news(5, [entry(evening)]))
    expect(await store.missingEvening()).toBeNull()
    expect(await store.closeMissingEvening({ id: evening.id, orders: 1, open: 1 })).toBe(false)
  })

  test('is closed again on a server that has lost it', async () => {
    const { store, queue, talk } = await openCashier(lost)
    await store.closeMissingEvening((await store.missingEvening())!)
    await talk(({ operations = [], cursor }) => ({ data: { ...news(cursor).data, accepted: operations.map(({ id }) => id) } }))
    expect(await queue()).toEqual([])
    const sent = await talk({ status: 409 }, news(3, list))
    expect(sent.map(({ type }) => type)).toEqual(['order.create', 'evening.close'])
  })

  test('leaves its delivered orders to be found, before and after it is closed', async () => {
    const { store } = await openCashier(lost, delivered)
    const found = async () => ofEvening(await store.trackedOrders(), 'another').map(({ number }) => number)
    expect(await found()).toEqual([41])
    await store.closeMissingEvening((await store.missingEvening())!)
    expect(await found()).toEqual([41])
  })
})

test('the cashier remembers which QRs have been shown, and never takes them for read', async () => {
  const db = createDatabase()
  const cashier = createDevice('cashier', db)
  await cashier.openEvening(1)
  await cashier.confirmOrder({ id: order.id, number: 1, customer: 'Zoë', note: '', lines: [{ productId: 1, name: 'Acqua', priceCents: 100, quantity: 1 }] })
  expect(await cashier.trackedOrders()).toMatchObject([{ qrShown: false, delivery: 'queued' }])
  await cashier.markQrShown(order.id, 'order')
  expect(await createDevice('cashier', db).trackedOrders()).toMatchObject([{ qrShown: true, delivery: 'queued' }])
})
