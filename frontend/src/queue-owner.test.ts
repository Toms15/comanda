import { Dexie } from 'dexie'
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb'
import { describe, expect, test, vi } from 'vitest'
import mergeCases from '../../shared/merge-cases.json'
import type { ApiResult } from './api'
import { leave } from './leaving'
import { createLocalStore, openDatabase } from './local-store'
import type { Operation } from './operations'
import { createSession, type Session, type User, type UserStorage } from './session'
import { category, createDatabase, createServer, news, openApp, product } from './sync-fakes'

const acqua = { productId: 1, name: 'Acqua', priceCents: 100, quantity: 2 }
const cassa: User = { username: 'cassa', role: 'cashier' }
const cassa2: User = { username: 'cassa2', role: 'cashier' }
const cucina: User = { username: 'cucina', role: 'operator' }
const admin: User = { username: 'capo', role: 'admin' }

/** A device with its database and its storage, and a server that knows these users. Pass the same one twice to open another tab. */
function openDevice(db = createDatabase(), storage = createStorage()) {
  /** Whose session is open on the server. */
  const server = { user: null as User | null, offline: false, calls: [] as string[], during: async (_path: string) => {} }
  const api = async (method: string, path: string, body?: unknown): Promise<ApiResult> => {
    server.calls.push(`${method} ${path}`)
    await server.during(path)
    if (server.offline) throw new TypeError('Failed to fetch')
    const reply = (status: number, data: unknown = null) => ({ status, data, retryAfter: null })
    if (path === '/api/login') {
      // As MySQL looks it up: neither case nor spaces of who types count, only the account that is found.
      const typed = (body as { username: string }).username.trim().toLowerCase()
      const found = [cassa, cassa2, cucina, admin].find(({ username }) => username === typed)
      if (!found) return reply(422)
      server.user = found
      return reply(200, found)
    }
    if (!server.user) return reply(401)
    if (path === '/api/user') return reply(200, server.user)
    server.user = null
    return reply(204)
  }
  const store = createLocalStore(db, { user: () => session.user.value, now: Date.now })
  const session: Session = createSession(api, storage, (user) => store.admit(user))
  const sync = { start: vi.fn(), stop: vi.fn(), now: vi.fn() }
  const confirm = (number: number) => store.confirmOrder({ id: crypto.randomUUID(), number, customer: `Cliente ${number}`, note: '', lines: [acqua] })
  return { db, storage, store, session, server, sync, confirm, leave: (accepted?: boolean) => leave({ session, store, sync }, accepted) }
}

function createStorage(): UserStorage & { clear: () => void } {
  let value: string | null = null
  return { getItem: () => value, setItem: (_key, next) => void (value = next), removeItem: () => void (value = null), clear: () => void (value = null) }
}

/** «cassa» with an evening open and one order, both still to be sent. */
async function openStand() {
  const device = openDevice()
  await device.session.login('cassa', 'segreta')
  await device.store.openEvening(1)
  await device.confirm(1)
  return device
}
const emptyQueue = ({ db }: { db: ReturnType<typeof createDatabase> }) => db.queue.clear()

describe('with something in the queue', () => {
  test.each(['cucina', 'cassa2', 'CASSA2 ', 'capo'])('%s cannot enter after the session has expired, and no session of theirs is left open', async (typed) => {
    const device = await openStand()
    device.server.user = null
    expect(await device.session.check()).toBeNull()
    expect(device.session.user.value).toBeNull()

    expect(await device.session.login(typed, 'segreta')).toMatch(/^Su questo dispositivo ci sono 2 operazioni da inviare: può entrare solo «cassa»\. Tu usa un altro/)
    expect(device.session.user.value).toBeNull()
    expect(device.storage.getItem('')).toBeNull()
    expect(device.server.user).toBeNull()
    expect(await device.db.queue.count()).toBe(2)
  })

  test.each(['cassa', 'Cassa', ' CASSA '])('who made it enters, also typing «%s»', async (typed) => {
    const device = await openStand()
    device.server.user = null
    await device.session.check()

    expect(await device.session.login(typed, 'segreta')).toBeNull()
    expect(device.session.user.value).toEqual(cassa)
    expect(await device.store.pending(10)).toHaveLength(2)
  })

  test('an account created again with the same name can enter, even if written in another way', async () => {
    const { store } = await openStand()
    expect(await store.admit({ username: 'Cassa', role: 'cashier' })).toBeNull()
  })

  test('the same holds when the browser has forgotten the user but not the data, whoever the server says is signed in', async () => {
    const device = await openStand()
    device.storage.clear()
    const other = openDevice(device.db, device.storage)
    other.server.user = cucina
    expect(await other.session.check()).toContain('può entrare solo «cassa»')
    expect(other.session.user.value).toBeNull()
    expect(other.server.user).toBeNull()

    other.server.user = cassa
    expect(await other.session.check()).toBeNull()
    expect(other.session.user.value).toEqual(cassa)
  })

  test('if the server cannot close the session of who was kept out, it is closed the next time', async () => {
    const device = await openStand()
    device.server.user = null
    await device.session.check()
    device.server.during = async (path) => void (device.server.offline = path === '/api/logout')
    expect(await device.session.login('cucina', 'segreta')).toContain('«cassa»')
    expect(device.server.user).toEqual(cucina)

    device.server.during = async () => {}
    device.server.offline = false
    await device.session.check()
    expect(device.server.user).toBeNull()
    expect(device.session.user.value).toBeNull()
  })

  test('who has changed role goes on working, and is told who can put it right', async () => {
    const device = await openStand()
    device.server.user = { username: 'cassa', role: 'operator' }
    expect(await device.session.check()).toContain('ora «cassa» è Operatore, e prima era Cassa')
    expect(device.session.user.value).toEqual(cassa)
    expect(await device.db.queue.count()).toBe(2)
    expect(device.server.user).not.toBeNull()
  })

  test('once it has been sent, anybody can enter', async () => {
    const device = await openStand()
    device.server.user = null
    await device.session.check()
    await emptyQueue(device)
    expect(await device.session.login('cucina', 'segreta')).toBeNull()
    expect(device.session.user.value).toEqual(cucina)
  })

  test('the next one to use the device becomes the owner of what comes next', async () => {
    const device = await openStand()
    await emptyQueue(device)
    await device.leave()
    await device.session.login('cassa2', 'segreta')
    await device.confirm(2)
    expect(await device.store.claims()).toEqual([{ role: 'cashier', username: 'cassa2', count: 1 }])
  })

  test('if the local data does not open nobody is kept out', async () => {
    const api = async () => ({ status: 200, data: cucina, retryAfter: null })
    for (const admit of [() => Promise.reject(new Error('Broken')), () => new Promise<never>(() => {})]) {
      vi.useFakeTimers()
      const entering = createSession(api, createStorage(), admit).login('cucina', 'segreta')
      await vi.advanceTimersByTimeAsync(3000)
      vi.useRealTimers()
      expect(await entering).toBeNull()
    }
  })
})

describe('a queue made before its owner was remembered', () => {
  async function oldDevice(...authors: ('cashier' | 'operator')[]) {
    const device = openDevice()
    const [opening, , received] = mergeCases[0]!.operations as Operation[]
    await device.db.queue.bulkAdd(authors.map((author) => (author === 'cashier' ? opening! : received!)))
    return device
  }

  test('belongs to the first one of that role who enters', async () => {
    const device = await oldDevice('cashier')
    expect(await device.session.login('cucina', 'segreta')).toContain('può entrare solo un utente «Cassa»')
    expect(await device.session.login('cassa2', 'segreta')).toBeNull()
    device.server.user = null
    await device.session.check()
    expect(await device.session.login('cassa', 'segreta')).toContain('«cassa2»')
  })

  test('with operations of both roles, each can send its own and leave', async () => {
    const device = await oldDevice('cashier', 'operator')
    expect(await device.session.login('capo', 'segreta')).toContain('può entrare solo un utente «Cassa» o un utente «Operatore»')
    expect(await device.session.login('cassa', 'segreta')).toBeNull()
    expect(await device.leave()).toMatchObject({ state: 'unsent' })
    await device.store.settle((await device.store.pending(10)).map(({ id }) => id), [])
    expect(await device.leave()).toEqual({ state: 'left' })
    expect(await device.session.login('cucina', 'segreta')).toBeNull()
    expect(await device.store.pending(10)).toHaveLength(1)
  })
})

describe('signing out', () => {
  test('is stopped by what is still to be sent, without even asking the server', async () => {
    const device = await openStand()
    device.server.calls.length = 0
    expect(await device.leave()).toEqual({ state: 'unsent', unsent: { queued: 2, refused: 0, doubtful: false } })
    expect(device.session.user.value).toEqual(cassa)
    expect(device.server.calls).toEqual([])
    expect(device.sync.now).toHaveBeenCalled()
    expect(device.sync.stop).not.toHaveBeenCalled()
  })

  test('sees an order that is being saved at that very moment, or that another tab has just saved', async () => {
    const device = await openStand()
    await emptyQueue(device)
    const saving = device.confirm(2)
    expect(await device.leave()).toMatchObject({ state: 'unsent', unsent: { queued: 1 } })
    await saving

    await emptyQueue(device)
    const tab = openDevice(device.db, device.storage)
    await tab.confirm(3)
    expect(await device.leave()).toMatchObject({ state: 'unsent', unsent: { queued: 1 } })
  })

  test('sees what the sync in progress leaves behind before it stops', async () => {
    const device = await openStand()
    await emptyQueue(device)
    let saving: Promise<unknown> | undefined
    device.sync.stop.mockImplementation(() => void (saving = device.confirm(2)))
    expect(await device.leave()).toMatchObject({ state: 'unsent', unsent: { queued: 1 } })
    await saving
    expect(device.sync.start).toHaveBeenCalledOnce()
    expect(device.server.user).toEqual(cassa)
  })

  test('if an order of another tab slips in while the server answers, it stays, and only its owner can enter', async () => {
    const device = await openStand()
    await emptyQueue(device)
    const tab = openDevice(device.db, device.storage)
    device.server.during = async (path) => void (path === '/api/logout' && (await tab.confirm(2)))
    expect(await device.leave()).toEqual({ state: 'left' })
    expect(await device.store.claims()).toEqual([{ role: 'cashier', username: 'cassa', count: 1 }])
    device.server.during = async () => {}
    expect(await device.session.login('cucina', 'segreta')).toContain('«cassa»')
    expect(await device.session.login('cassa', 'segreta')).toBeNull()
  })

  test('with no network the user stays, and goes on syncing', async () => {
    const device = await openStand()
    await emptyQueue(device)
    device.server.offline = true
    expect(await device.leave()).toMatchObject({ state: 'failed', problem: expect.stringContaining('Controlla la connessione') })
    expect(device.session.user.value).toEqual(cassa)
    expect(device.sync.start).toHaveBeenCalledOnce()
  })

  test('the refused operations are said first, then stay on the device', async () => {
    const device = await openStand()
    const [opening, order] = await device.db.queue.toArray()
    await device.store.settle([opening!.id], [{ id: order!.id, reason: 'malformed' }])
    expect(await device.leave()).toEqual({ state: 'unsent', unsent: { queued: 0, refused: 1, doubtful: false } })
    expect(await device.leave(true)).toEqual({ state: 'left' })
    expect(await device.session.login('cucina', 'segreta')).toBeNull()
    expect(await device.db.refused.count()).toBe(1)
    // Those of somebody else are not theirs to send.
    await device.store.retryRefused()
    expect(await device.db.refused.count()).toBe(1)
  })

  test('while nobody knows what the server has lost it is stopped, and nobody else can enter', async () => {
    const device = await openStand()
    await emptyQueue(device)
    await device.store.doubtServer()
    expect(await device.leave()).toMatchObject({ state: 'unsent', unsent: { queued: 0, doubtful: true } })
    device.server.user = null
    await device.session.check()
    expect(await device.session.login('cucina', 'segreta')).toContain('ci sono dati da ricontrollare con il server: può entrare solo «cassa»')
  })

  test('if the local data cannot be read, or never answers, it says so', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { session, sync } = await openStand()
    for (const unsent of [() => Promise.reject(new Error('Broken')), () => new Promise<never>(() => {})]) {
      vi.useFakeTimers()
      const leaving = leave({ session, sync, store: { unsent } })
      await vi.advanceTimersByTimeAsync(3000)
      vi.useRealTimers()
      expect(await leaving).toEqual({ state: 'unknown' })
    }
  })

  test('the admin has nothing here, and leaves without looking', async () => {
    const device = openDevice()
    await device.session.login('capo', 'segreta')
    expect(await leave({ ...device, store: { unsent: () => Promise.reject(new Error('Broken')) } })).toEqual({ state: 'left' })
  })
})

describe('the operations a server has refused', () => {
  const cashier = (db = createDatabase()) => ({ db, store: createLocalStore(db, { user: () => cassa, now: Date.now }) })
  const types = ['evening.open', 'evening.close', 'evening.reopen', 'order.create', 'order.cancel', 'order.resolve']
  /** As a server of before the closings and the cancellations, which does not say what it understands. */
  const older = ({ cursor, operations = [] }: { cursor: number; operations?: Operation[] }) => {
    const unknown = operations.filter(({ type }) => type !== 'evening.open' && type !== 'order.create')
    return {
      data: {
        ...news(cursor).data,
        accepted: operations.filter((operation) => !unknown.includes(operation)).map(({ id }) => id),
        refused: unknown.map(({ id }) => ({ id, reason: 'malformed' })),
      },
    }
  }
  const newer = ({ cursor }: { cursor: number }) => ({ data: { ...news(cursor).data, types } })

  async function refusedByAnOlderServer() {
    const device = cashier()
    const { store } = device
    await store.openEvening(1)
    const id = crypto.randomUUID()
    await store.confirmOrder({ id, number: 1, customer: 'Anna', note: '', lines: [acqua] })
    await store.cancelOrder(id, 'new', { restock: true, reason: 'Ha cambiato idea' } as never)
    const evening = (await store.evening())!
    await store.closeEvening(evening.id, await store.unfinished(evening.id))
    await openApp(createServer(older), store).idleFor(3000)
    expect((await store.refusedOperations()).map(({ operation, order }) => [operation.type, order])).toEqual([
      ['order.cancel', { number: 1, customer: 'Anna' }],
      ['evening.close', undefined],
    ])
    return device
  }

  test('leave by themselves, once, when a server that knows them answers: the closing last', async () => {
    const { store } = await refusedByAnOlderServer()
    const server = createServer(older, newer)
    const { clock, idleFor } = openApp(server, store)
    await idleFor(3000)
    // The older one says nothing: they are not sent to it again.
    expect(server.sent).toEqual([])
    clock.pass(3000)
    await idleFor(3000)
    expect(server.sent.flat().map(({ type }) => type)).toEqual(['order.cancel', 'evening.close'])
    expect(await store.refused()).toBe(0)
    expect(await store.queued()).toBe(0)
  })

  test('are never sent in a circle: refused again by a server that knows them, they wait for somebody', async () => {
    const { store } = await refusedByAnOlderServer()
    const strict = ({ cursor, operations = [] }: { cursor: number; operations?: Operation[] }) => ({
      data: { ...news(cursor).data, types, accepted: [], refused: operations.map(({ id }) => ({ id, reason: 'malformed' })) },
    })
    const server = createServer(...Array(20).fill(strict))
    const { sync, clock, idleFor } = openApp(server, store)
    await idleFor(3000)
    for (let i = 0; i < 5; i++) {
      clock.pass(3000)
      await idleFor(3000)
    }
    expect(server.sent).toHaveLength(1)
    expect(await store.refused()).toBe(2)

    await store.retryRefused()
    sync.now()
    await vi.waitFor(async () => expect(await store.refused()).toBe(2))
    await vi.waitFor(() => expect(server.sent).toHaveLength(2))
  })

  test('go before the orders that are waiting, and their closing after them', async () => {
    const { db, store } = await refusedByAnOlderServer()
    const evening = (await db.evenings.toArray())[0]!.id
    await store.reopenEvening(evening)
    await store.confirmOrder({ id: crypto.randomUUID(), number: 2, customer: 'Bruno', note: '', lines: [acqua] })
    await store.retryRefused()
    expect((await db.queue.toArray()).map(({ type }) => type)).toEqual(['order.cancel', 'evening.reopen', 'order.create', 'evening.close'])
    expect(await store.refused()).toBe(0)
  })
})

describe('updating the app', () => {
  /** What each version has changed: see `openDatabase`. */
  const STORES: Record<number, Record<string, string>> = {
    1: { categories: 'id', products: 'id', queue: '++', meta: '' },
    2: { evenings: 'id', orders: 'id, evening, unconfirmed', queue: '++, id', refused: 'id' },
    5: { movements: 'id, productId' },
    6: { productStates: 'id', movements: 'id, productId, operation.at' },
  }

  test.each([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])('from version %i of the local data the queue and the refused operations stay as they were, and leave', async (version) => {
    const options = { indexedDB: new IDBFactory(), IDBKeyRange }
    const old = new Dexie('comanda', options)
    for (let number = 1; number <= version; number++) old.version(number).stores(STORES[number] ?? {})
    const [opening, order] = mergeCases[0]!.operations as Operation[]
    const closing = { ...opening!, id: crypto.randomUUID(), type: 'evening.close', data: { evening_id: opening!.id, sequence: 1 } } as Operation
    await old.table('queue').bulkAdd([opening, order])
    await old.table('meta').put({ cursor: 5, syncedAt: 5 }, 'sync')
    if (version > 1) await old.table('refused').add({ id: closing.id, reason: 'malformed', operation: closing })
    old.close()

    const db = openDatabase(options)
    const store = createLocalStore(db, { user: () => cassa, now: Date.now })
    expect(await db.queue.toArray()).toEqual([opening, order])
    expect(await db.refused.toArray()).toEqual(version > 1 ? [{ id: closing.id, reason: 'malformed', operation: closing }] : [])
    expect(await store.admit(cassa)).toBeNull()

    const types = [opening!.type, order!.type, closing.type]
    const answer = ({ cursor }: { cursor: number }) => {
      if (cursor > 7) return { status: 409 }
      return { data: { ...news(7, cursor === 7 ? [] : [category(1, 'Bibite'), product(1, 'Acqua')]).data, types } }
    }
    const server = createServer(answer, answer, answer)
    await openApp(server, store).idleFor(3000)
    expect(server.sent.at(-1)!.at(-1)).toEqual(version > 1 ? closing : order)
    expect(await db.queue.count()).toBe(0)
    expect(await db.refused.count()).toBe(0)
  })
})
