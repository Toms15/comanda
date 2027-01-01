import { describe, expect, test } from 'vitest'
import mergeCases from '../../shared/merge-cases.json'
import type { LocalStore } from './local-store'
import type { Order } from './merge'
import type { Operation, OrderStatus } from './operations'
import { toPrepare, waitingTime } from './preparation'
import { category, createDatabase, createDevice, createServer, news, openApp } from './sync-fakes'

const [evening, first] = mergeCases[0]!.operations as Operation[]
const second = { ...first!, id: 'b0000000-0000-4000-8000-000000000001', at: first!.at + 1, data: { ...first!.data, number: 42 } } as Operation
const [A, B] = [first!.id, second.id]
const entry = (data: unknown) => ({ type: 'operation', data })

/** An operator's device with two new orders, and what it has said since. */
async function openKitchen() {
  const db = createDatabase()
  let time = first!.at
  const store = createDevice('operator', db, () => ++time)
  await receive(store, 0, evening, first, second)
  const statuses = async () => Object.fromEntries((await store.orders()).map(({ number, status }) => [number, status]))
  const queued = async () =>
    (await db.queue.toArray()).flatMap(({ type, data }) => (type === 'order.status' ? [[data.order_id, data.status, data.sequence]] : []))
  return { db, store, statuses, queued }
}

async function receive(store: LocalStore, from: number, ...operations: unknown[]) {
  const app = openApp(createServer(news(from + operations.length, operations.map(entry))), store)
  await app.idleFor(3000)
  app.sync.stop()
}

describe('moving an order', () => {
  test('goes one step at a time up to the delivery, and each step is sent', async () => {
    const { store, statuses, queued } = await openKitchen()
    expect(await statuses()).toEqual({ 41: 'new', 42: 'new' })

    await store.moveOrder(A, 'new', 'preparing')
    await store.moveOrder(A, 'preparing', 'ready')
    await store.moveOrder(A, 'ready', 'delivered')

    expect(await statuses()).toEqual({ 41: 'delivered', 42: 'new' })
    expect(await queued()).toEqual([[A, 'preparing', 1], [A, 'ready', 2], [A, 'delivered', 3]])
  })

  test('two quick taps move it by one step', async () => {
    const { store, statuses, queued } = await openKitchen()
    await Promise.all([store.moveOrder(A, 'new', 'preparing'), store.moveOrder(A, 'new', 'preparing')])
    await store.moveOrder(A, 'new', 'preparing')

    expect(await statuses()).toEqual({ 41: 'preparing', 42: 'new' })
    expect(await queued()).toHaveLength(1)
  })

  test('nothing is said about an order that has not arrived', async () => {
    const { store, queued } = await openKitchen()
    await store.moveOrder(crypto.randomUUID(), 'new', 'preparing')
    expect(await queued()).toEqual([])
    expect(await store.lastMove()).toBeNull()
  })

  test('if it cannot be queued, the order stays where it was and there is nothing to undo', async () => {
    const { db, store, statuses } = await openKitchen()
    db.queue.hook('creating', () => {
      throw new Error('QuotaExceeded')
    })
    await expect(store.moveOrder(A, 'new', 'preparing')).rejects.toThrow()
    expect(await statuses()).toEqual({ 41: 'new', 42: 'new' })
    expect(await store.lastMove()).toBeNull()
  })

  test('goes on from the highest sequence, whoever used it', async () => {
    const { store, statuses, queued } = await openKitchen()
    const other = { ...first!, id: crypto.randomUUID(), type: 'order.status', author: 'operator', data: { order_id: A, status: 'ready', sequence: 7 } }
    await receive(store, 3, other)
    expect(await statuses()).toMatchObject({ 41: 'ready' })

    await store.moveOrder(A, 'ready', 'delivered')
    expect(await queued()).toEqual([[A, 'delivered', 8]])
  })

  test('after the server has gone back in time, the last status is sent again', async () => {
    const { store } = await openKitchen()
    await store.moveOrder(A, 'new', 'preparing')
    await store.moveOrder(A, 'preparing', 'ready')
    const all = [category(1, 'Bibite'), entry(evening), entry(first), entry(second)]
    await openApp(createServer(), store).idleFor(3000)
    expect(await store.queued()).toBe(0)

    const server = createServer({ status: 409 }, news(4, all))
    await openApp(server, store).idleFor(3000)
    const again = server.sent.flat().flatMap(({ type, data }) => (type === 'order.status' ? [[data.order_id, data.status, data.sequence]] : []))
    expect(again).toEqual([[A, 'ready', 2]])
  })
})

describe('undoing the last move', () => {
  test('goes back with a higher sequence, once', async () => {
    const { store, statuses, queued } = await openKitchen()
    await store.moveOrder(B, 'new', 'preparing')
    await store.moveOrder(A, 'new', 'preparing')
    await store.moveOrder(A, 'preparing', 'ready')
    const last = (await store.lastMove())!
    expect(last).toMatchObject({ number: 41, customer: 'Zoë 🍺', from: 'preparing', to: 'ready' })

    await Promise.all([store.undoMove(last.id), store.undoMove(last.id)])

    expect(await statuses()).toEqual({ 41: 'preparing', 42: 'preparing' })
    expect(await store.lastMove()).toBeNull()
    expect((await queued()).slice(2)).toEqual([[A, 'ready', 2], [A, 'preparing', 3]])
  })

  test('is still possible after closing the app', async () => {
    const { db, store, statuses } = await openKitchen()
    await store.moveOrder(A, 'new', 'preparing')
    const reopened = createDevice('operator', db)
    await reopened.undoMove((await reopened.lastMove())!.id)
    expect(await statuses()).toEqual({ 41: 'new', 42: 'new' })
  })

  test('changes only the order shown when the button was pressed', async () => {
    const { store, statuses } = await openKitchen()
    await store.moveOrder(A, 'new', 'preparing')
    const shown = (await store.lastMove())!
    await store.moveOrder(B, 'new', 'preparing')
    await store.undoMove(shown.id)
    expect(await statuses()).toEqual({ 41: 'preparing', 42: 'preparing' })
  })

  test('is not offered once another device has moved the same order', async () => {
    const { store, statuses } = await openKitchen()
    await store.moveOrder(A, 'new', 'preparing')
    const last = (await store.lastMove())!
    const other = { ...first!, id: crypto.randomUUID(), type: 'order.status', author: 'operator', data: { order_id: A, status: 'ready', sequence: 2 } }
    await receive(store, 3, other)

    expect(await store.lastMove()).toBeNull()
    await store.undoMove(last.id)
    expect(await statuses()).toMatchObject({ 41: 'ready' })
  })
})

const HOUR = 3_600_000
const now = Date.UTC(2026, 7, 14, 20)
const minutesAgo = (minutes: number) => now - minutes * 60_000

describe('the waiting time', () => {
  test.each<[string, number, number | null, string]>([
    ['just arrived', minutesAgo(0.5), minutesAgo(0.4), '< 1 min'],
    ['some minutes', minutesAgo(12.9), minutesAgo(12.8), '12 min'],
    ['confirmed offline, and received later', minutesAgo(25), minutesAgo(2), '25 min'],
    ['confirmed offline, and received more than an hour later', minutesAgo(172), minutesAgo(2), '2 h 52'],
    ['more than an hour', minutesAgo(65), minutesAgo(65), '1 h 05'],
    ['the clock of the cashier is ahead', now + 2 * HOUR, minutesAgo(5), '5 min'],
    ['the clock of the cashier is far behind', 0, minutesAgo(5), '5 min'],
    ['the clock of this device has gone back', now + 3 * HOUR, now + 3 * HOUR, '< 1 min'],
    ['not confirmed as received yet', now + HOUR, null, '< 1 min'],
    ['left open since the evening before', now - 24 * HOUR, now - 24 * HOUR, '> 10 h'],
  ])('%s', (_case, confirmedAt, receivedAt, expected) => {
    expect(waitingTime({ confirmedAt, receivedAt }, now).text).toBe(expected)
  })
})

test('the waiting time reads well aloud', () => {
  const spoken = (minutes: number) => waitingTime({ confirmedAt: minutesAgo(minutes), receivedAt: null }, now).spoken
  expect([0, 1, 12, 61, 125, 900].map(spoken)).toEqual(['meno di 1 minuto', '1 minuto', '12 minuti', '1 ora e 1 minuto', '2 ore e 5 minuti', 'oltre 10 ore'])
})

test('what is still to prepare is what is new or being prepared, by product and with its latest name', () => {
  const order = (status: OrderStatus, ...lines: [number, string, number][]): Order => ({
    id: crypto.randomUUID(), eveningId: 'any', number: 1, customer: 'Mario', note: null, confirmedAt: 0, receivedAt: null, statusAt: null, status, cancellation: null, arrival: null,
    lines: lines.map(([productId, name, quantity]) => ({ productId, name, quantity, priceCents: 100 })),
  })
  const orders = [
    order('new', [1, 'Toast', 2], [2, 'Acqua', 1], [1, 'Toast', 1]),
    order('preparing', [1, 'Toast farcito', 4]),
    order('ready', [1, 'Toast farcito', 50], [3, 'Birra', 1]),
    order('delivered', [2, 'Acqua', 50]),
  ]
  expect(toPrepare(orders)).toEqual([
    { productId: 2, name: 'Acqua', quantity: 1 },
    { productId: 1, name: 'Toast farcito', quantity: 7 },
  ])
})
