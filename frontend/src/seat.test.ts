import { Dexie } from 'dexie'
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb'
import { describe, expect, test, vi } from 'vitest'
import type { ApiResult } from './api'
import { missingHere, missingOnServer } from './counting'
import { NotAtWork, openDatabase, type LocalStore } from './local-store'
import { operationsOf } from './merge'
import type { Operation } from './operations'
import type { SeatRole } from './seat'
import type { SyncRequest } from './sync'
import { category, createDatabase, createDevice, createServer, news, openApp, product, type Reply } from './sync-fakes'
import { takeOver } from './takeover'

const START = Date.UTC(2026, 7, 14, 18)
const uuid = () => crypto.randomUUID() as string
const entry = (data: unknown) => ({ type: 'operation', data })
const acqua = { productId: 1, name: 'Acqua', priceCents: 100, quantity: 2 }
const list = [category(1, 'Bibite'), product(1, 'Acqua')]

/** As the real one: a log, and a seat for each role. */
function createStand() {
  const log: unknown[] = [...list]
  const seats: Partial<Record<SeatRole, { device: string; generation: number }>> = {}
  const state = { offline: false, pageSize: 200 }
  const describeSeat = (role: SeatRole, device: string) => {
    const seat = seats[role]!
    const base = { role, generation: seat.generation }
    return seat.device === device ? { ...base, active: true } : { ...base, active: false, since_ago: 1000, seen_ago: 2000, queued: 0 }
  }
  const sync = (body: SyncRequest): { data: Record<string, unknown> } => {
    const { role, device } = body.seat!
    seats[role] ??= { device, generation: 0 }
    const seat = describeSeat(role, device)
    for (const operation of body.operations ?? []) {
      if (!log.some((item) => (item as { data: Operation }).data.id === operation.id)) log.push(entry(structuredClone(operation)))
    }
    const entries = log.slice(body.cursor, body.cursor + state.pageSize)
    const cursor = body.cursor + entries.length
    return { data: { entries, cursor, more: cursor < log.length, seat } }
  }
  const api = async (_method: string, _path: string, body: unknown): Promise<ApiResult> => {
    if (state.offline) throw new TypeError('Failed to fetch')
    const { role, device, seen } = body as { role: SeatRole; device: string; seen: number }
    const changed = seats[role]!.generation !== seen
    if (!changed) seats[role] = { device, generation: seen + 1 }
    return { status: changed ? 409 : 200, retryAfter: null, data: { seat: describeSeat(role, device) } }
  }
  return { log, seats, state, sync, api }
}
type Stand = ReturnType<typeof createStand>

/** One attempt after the other, until the app has nothing more to ask. */
async function talk(stand: Stand, store: LocalStore, ...replies: Reply[]) {
  const server = createServer(...replies, ...Array<Reply>(30).fill(stand.sync))
  const app = openApp(server, store)
  await app.idleFor(3000)
  app.sync.stop()
  return { ...server, rival: app.sync.rival.value, status: app.sync.status.value }
}
function openTablet(role: SeatRole = 'cashier', db = createDatabase()) {
  let time = START
  return { db, store: createDevice(role, db, () => ++time) }
}
const confirm = async (store: LocalStore, customer: string, number?: number) => {
  const id = uuid()
  await store.confirmOrder({ id, number: number ?? (await store.evening())!.nextNumber, customer, note: '', lines: [acqua] })
  return id
}
/** A cashier at work with an evening open, and another device that takes its place. */
async function replaceCashier() {
  const stand = createStand()
  const old = openTablet()
  await talk(stand, old.store)
  await old.store.openEvening(41)
  await confirm(old.store, 'Mario')
  await talk(stand, old.store)
  const next = openTablet()
  const { rival } = await talk(stand, next.store)
  const take = () => takeOver({ api: stand.api, store: next.store }, rival!.generation)
  return { stand, old, next, take }
}

describe('the first device', () => {
  test('works without being asked anything, once it has received everything', async () => {
    const stand = createStand()
    const { store } = openTablet()
    expect(await store.seat()).toBeNull()
    await talk(stand, store)

    expect(await store.seat()).toMatchObject({ state: 'active', generation: 0 })
    await store.openEvening(1)
    await talk(stand, store)
    // As the operations made before the seats: they are never written again.
    expect(stand.log.at(-1)).toMatchObject({ data: { type: 'evening.open' } })
    expect((stand.log.at(-1) as { data: object }).data).not.toHaveProperty('generation')
  })

  test('cannot work with only a part of what is on the server', async () => {
    const stand = createStand()
    stand.state.pageSize = 1
    const { store } = openTablet()
    const app = openApp(createServer(stand.sync, 'offline'), store)
    await vi.waitFor(() => expect(app.sync.status.value).toBe('offline'))
    app.sync.stop()
    expect((await store.seat())!.state).toBe('receiving')
    await expect(store.openEvening(1)).rejects.toThrow(NotAtWork)
    await talk(stand, store)
    await store.openEvening(1)
    expect(await store.queued()).toBe(1)
  })

  test('who was already working when the seats arrived goes on', async () => {
    const stand = createStand()
    const { store } = openTablet()
    await talk(stand, store, ({ cursor }) => news(cursor + 2, list))
    await store.openEvening(1)
    expect(await store.seat()).toBeNull()
    await talk(stand, store)
    expect((await store.seat())!.state).toBe('active')
  })

  test('two tabs are the same device, two roles have a seat each', async () => {
    const { db, store } = openTablet()
    const ids = await Promise.all([store.identify(), createDevice('cashier', db).identify(), createDevice('operator', db).identify()])
    expect(new Set(ids.map((identity) => identity!.device)).size).toBe(1)
    const stand = createStand()
    await talk(stand, store)
    expect(await createDevice('operator', db).seat()).toBeNull()
    expect(await createDevice('admin', db).identify()).toBeNull()
  })
})

describe('the new device', () => {
  test('cannot work until it has taken the seat and received everything, also in pages and after an interruption', async () => {
    const { stand, old, next, take } = await replaceCashier()
    expect(await next.store.seat()).toMatchObject({ state: 'standby', generation: 0 })
    await expect(confirm(next.store, 'Zoë', 1)).rejects.toThrow(NotAtWork)

    await confirm(old.store, 'Anna')
    await confirm(old.store, 'Ugo')
    await talk(stand, old.store)
    expect(await take()).toBe('taken')
    expect((await next.store.seat())!.state).toBe('receiving')
    await expect(confirm(next.store, 'Zoë', 1)).rejects.toThrow(NotAtWork)
    stand.state.pageSize = 1
    const app = openApp(createServer(stand.sync, 'offline'), next.store)
    await vi.waitFor(() => expect(app.sync.status.value).toBe('offline'))
    app.sync.stop()
    expect((await next.store.seat())!.state).toBe('receiving')

    await talk(stand, next.store)
    expect((await next.store.seat())!.state).toBe('active')
    expect((await next.store.orders()).map(({ customer }) => customer)).toEqual(['Mario', 'Anna', 'Ugo'])
    expect((await next.store.evening())!.nextNumber).toBe(44)
    await confirm(next.store, 'Zoë')
    expect((await next.db.queue.toArray())[0]).toMatchObject({ type: 'order.create', generation: 1, data: { number: 44 } })
  })

  test('an answer read before the takeover does not say that everything is here', async () => {
    const { stand, next, take } = await replaceCashier()
    const before = (body: SyncRequest) => {
      const answer = stand.sync(body)
      return take().then(() => answer)
    }
    const app = openApp(createServer(before as unknown as Reply, 'offline'), next.store)
    await app.idleFor(3000)
    app.sync.stop()
    expect((await next.store.seat())!).toMatchObject({ state: 'receiving', generation: 1 })
  })

  test('if the answer to the takeover is lost, the next sync says that it is done', async () => {
    const { stand, next } = await replaceCashier()
    const lost = async (...args: Parameters<Stand['api']>) => {
      await stand.api(...args)
      throw new TypeError('Failed to fetch')
    }
    expect(await takeOver({ api: lost, store: next.store }, 0)).toBe('unanswered')
    await talk(stand, next.store)
    expect(await next.store.seat()).toMatchObject({ state: 'active', generation: 1 })
  })

  test('without the network, or if another one has been faster, nothing changes', async () => {
    const { stand, next, take } = await replaceCashier()
    stand.state.offline = true
    expect(await take()).toBe('unanswered')
    stand.state.offline = false
    const third = openTablet()
    await talk(stand, third.store)
    expect(await takeOver({ api: stand.api, store: third.store }, 0)).toBe('taken')
    expect(await take()).toBe('changed')
    expect(await next.store.seat()).toMatchObject({ state: 'standby', generation: 1 })
  })

  test('a device used before goes on from the highest number, and not from its own last one', async () => {
    const { stand, old, next, take } = await replaceCashier()
    await take()
    await talk(stand, next.store)
    await confirm(next.store, 'Zoë', 60)
    await talk(stand, next.store)
    const { rival } = await talk(stand, old.store)
    expect(await takeOver({ api: stand.api, store: old.store }, rival!.generation)).toBe('taken')
    await talk(stand, old.store)
    expect(await old.store.seat()).toMatchObject({ state: 'active', generation: 2 })
    expect((await old.store.evening())!.nextNumber).toBe(61)
  })
})

describe('the device that was replaced', () => {
  test('stops as soon as it knows, and what it had confirmed until then is sent', async () => {
    const { stand, old, take } = await replaceCashier()
    await take()
    // It does not know yet.
    await confirm(old.store, 'Ultimo')
    const { sent, rival } = await talk(stand, old.store)
    expect(sent.flat().map(({ type }) => type)).toEqual(['order.create'])
    expect(rival).toMatchObject({ generation: 1, queued: 0, contact: { state: 'here' } })

    expect(await old.store.seat()).toMatchObject({ state: 'replaced', generation: 1 })
    expect(await old.store.queued()).toBe(0)
    const { id } = (await old.store.evening())!
    await expect(confirm(old.store, 'Tardi')).rejects.toThrow(NotAtWork)
    await expect(old.store.closeEvening(id, await old.store.unfinished(id))).rejects.toThrow(NotAtWork)
    await expect(old.store.cancelOrder((await old.store.orders())[0]!.id, 'new', { restock: false, reason: '', money: null })).rejects.toThrow(NotAtWork)
    expect(await old.store.queued()).toBe(0)
    expect(await old.store.orders()).toHaveLength(2)
  })

  test('an order confirmed in the same instant is either whole or not there', async () => {
    const { old } = await replaceCashier()
    const replaced = { role: 'cashier', active: false, generation: 1, since_ago: 0, seen_ago: 0, queued: 0 } as const
    const before = await old.store.queued()
    const [order] = await Promise.allSettled([confirm(old.store, 'Ora', 50), old.store.hearSeat(replaced, START)])
    const [late] = await Promise.allSettled([confirm(old.store, 'Dopo', 51)])
    expect(order.status).toBe('fulfilled')
    expect(late.status).toBe('rejected')
    expect(await old.store.queued()).toBe(before + 1)
    expect((await old.store.orders()).map(({ customer }) => customer)).toEqual(['Mario', 'Ora'])
  })

  test('gives way also to one of the same generation: so it is when the seats arrive and the server has chosen the other', async () => {
    const { stand, old, next } = await replaceCashier()
    stand.seats.cashier = { device: (await next.store.identify())!.device, generation: 0 }
    await talk(stand, old.store)
    expect(await old.store.seat()).toMatchObject({ state: 'replaced', generation: 0 })
  })

  test('two tabs stop together, and what each has confirmed until then is sent', async () => {
    const { stand, old, take } = await replaceCashier()
    const other = createDevice('cashier', old.db)
    await confirm(old.store, 'Prima scheda')
    await confirm(other, 'Seconda scheda')
    await take()
    await talk(stand, other)
    for (const tab of [old.store, other]) {
      expect((await tab.seat())!.state).toBe('replaced')
      await expect(confirm(tab, 'Tardi')).rejects.toThrow(NotAtWork)
      expect(await tab.queued()).toBe(0)
    }
    expect(stand.log.map((item) => (item as { data: { data?: { customer?: string } } }).data.data?.customer).filter(Boolean)).toEqual(['Mario', 'Prima scheda', 'Seconda scheda'])
  })

  test('tells what it still has, refused operations included, unless it is not sure', async () => {
    const { old } = await replaceCashier()
    await confirm(old.store, 'Uno')
    const refused = await confirm(old.store, 'Due')
    await old.store.settle([], [{ id: refused, reason: 'malformed' }])
    expect(await old.store.identify()).toMatchObject({ queued: 1, refused: 1 })
    await old.store.doubtServer()
    const identity = await old.store.identify()
    expect(identity).not.toHaveProperty('queued')
    expect(identity).not.toHaveProperty('refused')
  })

  test('can go back to work without being reopened when the server has lost the seats', async () => {
    const { stand, old, take } = await replaceCashier()
    await take()
    const server = createServer(stand.sync, stand.sync)
    const app = openApp(server, old.store)
    await vi.waitFor(() => expect(app.sync.rival.value).toMatchObject({ generation: 1 }))
    await app.idleFor(3000)
    server.replies.length = 0
    app.clock.pass(3000)
    await vi.waitFor(() => expect(app.sync.rival.value).toBeNull())
    expect((await old.store.seat())!.state).toBe('replaced')
    app.sync.stop()

    const lost = async () => ({ status: 409, retryAfter: null, data: { seat: null } })
    expect(await takeOver({ api: lost, store: old.store }, 1)).toBe('changed')
  })

  test('remembers it after a restart, and can still empty its queue and then be left', async () => {
    const { stand, old, take } = await replaceCashier()
    await confirm(old.store, 'Ultimo')
    await take()
    const replaced = { role: 'cashier', active: false, generation: 1, since_ago: 0, seen_ago: 0, queued: 0 } as const
    await old.store.hearSeat(replaced, START)
    const reopened = createDevice('cashier', old.db)
    expect((await reopened.seat())!.state).toBe('replaced')
    expect(await reopened.unsent()).toMatchObject({ queued: 1 })
    expect(await reopened.identify()).toMatchObject({ holding: false, generation: 1, queued: 1 })
    await talk(stand, reopened)
    expect(await reopened.unsent()).toEqual({ queued: 0, refused: 0, doubtful: false })
  })

  test('nothing but a clear answer makes it believe so', async () => {
    const { stand, old } = await replaceCashier()
    const seats: unknown[] = [
      null, 'replaced', {}, { active: false }, { role: 'cashier', active: false }, { role: 'cashier', active: 'no', generation: 5 },
      { role: 'operator', active: false, generation: 5, since_ago: 0, seen_ago: 0, queued: 0 },
    ]
    const answers = seats.map((seat): Reply => ({ cursor }) => ({ data: { entries: [], cursor, more: false, seat } }))
    for (const reply of [...answers, 'offline', { status: 500 }, { status: 403, data: { message: 'x' } }, { data: '<html>' }] as Reply[]) {
      const app = openApp(createServer(reply), old.store)
      await vi.waitFor(() => expect(app.sync.status.value).not.toBe('waiting'))
      app.sync.stop()
      expect((await old.store.seat())!.state).toBe('active')
    }
    void stand
  })

  test('a server gone back to a backup neither gives it the seat back nor takes it from the one at work', async () => {
    const { stand, old, next, take } = await replaceCashier()
    await take()
    await talk(stand, next.store)
    await talk(stand, old.store)
    stand.seats.cashier = { device: (await old.store.identify())!.device, generation: 0 }
    await talk(stand, old.store)
    await talk(stand, next.store)
    expect((await old.store.seat())!.state).toBe('replaced')
    expect((await next.store.seat())!.state).toBe('active')
  })

  test('an operator no longer tells that the orders have arrived, until the seat is theirs again', async () => {
    const stand = createStand()
    const [cashier, old, next] = [openTablet(), openTablet('operator'), openTablet('operator')]
    for (const { store } of [cashier, old, next]) await talk(stand, store)
    await takeOver({ api: stand.api, store: next.store }, 0)
    await cashier.store.openEvening(1)
    const order = await confirm(cashier.store, 'Mario')
    await talk(stand, cashier.store)

    await talk(stand, old.store)
    expect(await old.store.queued()).toBe(0)
    await expect(old.store.moveOrder(order, 'new', 'preparing')).rejects.toThrow(NotAtWork)
    await expect(old.store.loadStock(1, 10)).rejects.toThrow(NotAtWork)
    await expect(old.store.setProductStatus(1, 'sold_out')).rejects.toThrow(NotAtWork)
    expect(stand.log.filter((item) => (item as { data: Operation }).data.type === 'order.received')).toEqual([])

    await takeOver({ api: stand.api, store: old.store }, 1)
    await talk(stand, old.store)
    expect(stand.log.at(-1)).toMatchObject({ data: { type: 'order.received', generation: 2, data: { order_id: order } } })
  })
})

test('the version of the server counts, even if an older one has dropped the generation', async () => {
  const stand = createStand()
  const { db, store } = openTablet('operator')
  await talk(stand, store)
  const order = uuid()
  const decided = (status: string, sequence: number, more = {}) =>
    ({ id: uuid(), type: 'order.status', author: 'operator', device: uuid(), at: START, data: { order_id: order, status, sequence }, ...more }) as Operation
  const ready = decided('ready', 1, { generation: 1 })
  stand.log.push(entry(ready))
  await talk(stand, store)
  const { generation: _dropped, ...older } = ready as Operation & { generation: number }
  const preparing = decided('preparing', 2)
  stand.log.push(entry(older), entry(preparing))
  await talk(stand, store)
  // As the server and whoever has received only its version.
  expect((await db.orders.get(order))!.status).toEqual(preparing)
})

test('an app of before keeps its queue as it was, and receives again the generations it had dropped', async () => {
  const name = { indexedDB: new IDBFactory(), IDBKeyRange }
  const old = new Dexie('comanda', name)
  old.version(9).stores({
    categories: 'id', products: 'id', queue: '++, id', meta: '', evenings: 'id', orders: 'id, evening, unconfirmed', refused: 'id',
    movements: 'id, productId, operation.at', productStates: 'id',
  })
  const [evening, device] = [uuid(), uuid()]
  const opening = { id: evening, type: 'evening.open', author: 'cashier', device, at: START, data: { first_number: 1 } } as Operation
  const close = { id: uuid(), type: 'evening.close', author: 'cashier', device, at: START + 9, data: { evening_id: evening, sequence: 5 } } as Operation
  const reopen = { ...close, id: uuid(), type: 'evening.reopen', at: START + 5, data: { evening_id: evening, sequence: 2 } } as Operation
  await old.table('meta').bulkPut([{ cursor: 5, syncedAt: 1 }, device], ['sync', 'device'])
  await old.table('evenings').put({ id: evening, open: opening, changes: [close, reopen] })
  const queue = Array.from({ length: 120 }, (_, index) => ({ ...opening, id: uuid(), at: index }))
  await old.table('queue').bulkAdd(queue)
  old.close()

  const store = createDevice('cashier', openDatabase(name))
  expect(await store.evening()).toBeNull()
  expect(await store.pending(200)).toEqual(queue)
  expect(await store.identify()).toEqual({ role: 'cashier', device, queued: 120, refused: 0 })

  const answers: Reply[] = [{ status: 409 }, news(5, [...list, entry(opening), entry(close), entry({ ...reopen, generation: 1 })])]
  const app = openApp(createServer(...answers), store)
  await app.idleFor(3000)
  app.sync.stop()
  const records = (await openDatabase(name).evenings.toArray()).filter(({ id }) => id === evening)
  expect(operationsOf({ evening: records[0]! })).toContainEqual({ ...reopen, generation: 1 })
  expect((await store.evening())!.id).toBe(evening)
})

describe('who counts the stock', () => {
  const now = START
  const here = { state: 'here', seenAt: now, ago: 0 } as const
  const lost = { id: 1, role: 'cashier', replacedAt: now - 600_000, seenAt: now - 900_000, queued: 3, refused: 0 } as const
  test('is told which device is missing, and since when, while another one works in its place', () => {
    expect(missingHere('online', now, false, here, now, [])).toEqual([])
    expect(missingHere('online', now, false, here, now, [lost])).toEqual([
      'La cassa sostituita alle 19:50 può avere ordini o annullamenti non ancora arrivati: si è collegata l\'ultima volta alle 19:45, con 3 operazioni da inviare.',
    ])
    expect(missingOnServer(here, here, now, [{ ...lost, role: 'operator', seenAt: null, queued: null }])).toEqual([
      "L'app dell'operatore sostituita alle 19:50 può avere carichi o conteggi non ancora arrivati: non si sa quando si è collegata l'ultima volta.",
    ])
    expect(missingHere('online', now, false, here, now, [{ ...lost, queued: 0, refused: 1 }])[0]).toMatch(/19:45, con 1 operazione rifiutata\.$/)
    expect(missingHere('online', now, false, here, now, [{ ...lost, queued: 1, refused: 2 }])[0]).toMatch(/, con 1 operazione da inviare e 2 rifiutate\.$/)
    // One that has never been at work has not been replaced.
    expect(missingHere('online', now, false, here, now, [{ ...lost, replacedAt: null }])).toEqual([
      "Un altro dispositivo della cassa può avere ordini o annullamenti non ancora arrivati: si è collegato l'ultima volta alle 19:45, con 3 operazioni da inviare.",
    ])
    // Nothing was left then, which does not mean that nothing has been done since.
    expect(missingHere('online', now, false, here, now, [{ ...lost, queued: 0 }])[0]).toMatch(/19:45\.$/)
  })
})
