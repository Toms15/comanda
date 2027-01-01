import { describe, expect, test } from 'vitest'
import mergeCases from '../../shared/merge-cases.json'
import { cancelId, type Operation } from './operations'
import type { Role } from './session'
import { category, createDatabase, createDevice, createServer, news, openApp, type Reply } from './sync-fakes'

const [evening, first] = mergeCases[0]!.operations as Operation[]
const numbered = (number: number) =>
  ({ ...first!, id: `b0000000-0000-4000-8000-${String(number).padStart(12, '0')}`, at: first!.at + number, data: { ...first!.data, number } }) as Operation
const said = (type: string, author: string, id: string, data: object) => ({ ...first!, id, type, author, data })
const entry = (data: unknown) => ({ type: 'operation', data })

function openDeviceFor(role: Role = 'operator', db = createDatabase()) {
  const store = createDevice(role, db)
  let cursor = 0
  const talk = async (...replies: Reply[]) => {
    const app = openApp(createServer(...replies), store)
    await app.idleFor(3000)
    app.sync.stop()
  }
  const receive = (...operations: unknown[]) => talk(news((cursor += operations.length), operations.map(entry)))
  const arrivals = async () => Object.fromEntries((await store.orders()).flatMap(({ number, arrival }) => (arrival ? [[number, arrival]] : [])))
  return { db, store, talk, receive, arrivals }
}
/** One that has already received everything once. */
async function openKitchen() {
  const device = openDeviceFor()
  await device.receive(evening, numbered(1))
  return device
}

describe('a new order', () => {
  test('is one that reaches a device already in use: not those found the first time, even on many pages', async () => {
    const { talk, receive, arrivals } = openDeviceFor()
    await talk(news(2, [evening, numbered(1)].map(entry), true), news(3, [entry(numbered(2))]))
    expect(await arrivals()).toEqual({})
    await receive(evening, numbered(1), numbered(2), numbered(3), numbered(4))
    expect(await arrivals()).toEqual({ 3: 'untold', 4: 'untold' })
  })

  test('is told once, and stays new until it is seen, even after a restart', async () => {
    const { db, store, receive, arrivals } = await openKitchen()
    await receive(numbered(2), numbered(3))
    const ids = [numbered(2).id, numbered(3).id]
    // As two tabs would do.
    const told = await Promise.all([store.tellArrivals(), createDevice('operator', db).tellArrivals()])
    expect(told.flat().sort()).toEqual(ids)
    expect(await createDevice('operator', db).tellArrivals()).toEqual([])
    expect(await arrivals()).toEqual({ 2: 'told', 3: 'told' })

    await store.seeArrivals([ids[0]!])
    expect(await arrivals()).toEqual({ 3: 'told' })
  })

  test('sent again, or received again with everything else after a 409, is not new', async () => {
    const { store, talk, receive, arrivals } = await openKitchen()
    await receive(numbered(2))
    await store.seeArrivals(await store.tellArrivals())
    await receive(numbered(2))
    expect(await arrivals()).toEqual({})

    const all = [category(1, 'Bibite'), ...[evening, numbered(1), numbered(2), numbered(3)].map(entry)]
    await talk({ status: 409 }, news(5, all))
    // The only one this device did not know.
    expect(await arrivals()).toEqual({ 3: 'untold' })
  })

  test('is no longer one once somebody works on it, and does not become one again', async () => {
    const { store, receive, arrivals } = await openKitchen()
    await receive(numbered(2), numbered(3))
    await store.moveOrder(numbered(2).id, 'new', 'preparing')
    await receive(said('order.status', 'operator', crypto.randomUUID(), { order_id: numbered(3).id, status: 'preparing', sequence: 1 }))
    expect(await arrivals()).toEqual({})
    await store.undoMove((await store.lastMove())!.id)
    expect(await arrivals()).toEqual({})
    expect(await store.tellArrivals()).toEqual([])
  })

  test('cancelled before it is told is no work, whichever arrives first', async () => {
    const { receive, arrivals } = await openKitchen()
    const cancel = (number: number) => said('order.cancel', 'cashier', cancelId(numbered(number).id), { order_id: numbered(number).id, restock: true })
    await receive(numbered(2), cancel(2), cancel(3), numbered(3))
    expect(await arrivals()).toEqual({})
  })

  test.each(['order.status', 'order.cancel'])('with an %s saved by an older version, which does not know about it, is no longer one', async (type) => {
    const { db, store, receive, arrivals } = await openKitchen()
    await receive(numbered(2))
    const { id } = numbered(2)
    const later =
      type === 'order.status'
        ? { status: said(type, 'operator', crypto.randomUUID(), { order_id: id, status: 'delivered', sequence: 1 }) }
        : { cancel: said(type, 'cashier', cancelId(id), { order_id: id, restock: true }) }
    await db.orders.update(id, later as object)
    expect(await arrivals()).toEqual({})
    expect(await store.tellArrivals()).toEqual([])
  })

  test('is only for the operator', async () => {
    const { receive, arrivals } = openDeviceFor('cashier')
    await receive(evening)
    await receive(numbered(2))
    expect(await arrivals()).toEqual({})
  })
})
