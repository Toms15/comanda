// Stands in for the server, the time and the other tabs in the tests of the local data.
// Dexie's live queries run only where `indexedDB` is global, as in a browser. Each test still has a database of its own.
import 'fake-indexeddb/auto'
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb'
import { expect, vi } from 'vitest'
import type { ApiResult } from './api'
import type { Clock } from './clock'
import { createLocalStore, openDatabase, type LocalStore } from './local-store'
import type { Operation } from './operations'
import type { Role } from './session'
import { createSync, type Exclusive, type SyncRequest } from './sync'

type Answer = Partial<ApiResult> | 'offline' | 'silent' | Promise<Partial<ApiResult>>
/** As a function, it can look at the request. */
export type Reply = Answer | ((body: SyncRequest) => Answer)

/** Time moves only when the test says so. */
export function createClock() {
  let now = Date.UTC(2026, 7, 14, 18)
  let sleeping: { until: number; wake: () => void }[] = []
  const clock: Clock = {
    now: () => now,
    sleep: (ms, signal) =>
      new Promise((resolve) => {
        const sleeper = { until: now + ms, wake: resolve }
        if (signal.aborted) return resolve()
        sleeping.push(sleeper)
        signal.addEventListener('abort', () => {
          sleeping = sleeping.filter((other) => other !== sleeper)
          resolve()
        })
      }),
  }
  return {
    ...clock,
    waits: () => sleeping.map(({ until }) => until - now),
    pass(ms: number) {
      now += ms
      const due = sleeping.filter(({ until }) => until <= now)
      sleeping = sleeping.filter(({ until }) => until > now)
      for (const { wake } of due) wake()
    },
  }
}

/** Answers with the replies in order, then with nothing new. Unless a reply says otherwise, it accepts what it receives. */
export function createServer(...replies: Reply[]) {
  const cursors: number[] = []
  const sent: Operation[][] = []
  let open = 0
  let mostOpen = 0
  return {
    replies,
    cursors,
    /** The operations of each request that had some. */
    sent,
    open: () => open,
    mostOpen: () => mostOpen,
    async send(body: SyncRequest, signal: AbortSignal): Promise<ApiResult> {
      const { cursor, operations = [] } = body
      cursors.push(cursor)
      if (operations.length > 0) sent.push(operations)
      mostOpen = Math.max(mostOpen, ++open)
      try {
        const reply = await answer(replies.shift() ?? news(cursor), body)
        if (reply === 'offline') throw new TypeError('Failed to fetch')
        if (reply === 'silent') {
          return await new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
        }
        const data = isObject(reply.data) ? { accepted: operations.map(({ id }) => id), refused: [], ...reply.data } : null
        return { status: 200, retryAfter: null, ...reply, data }
      } finally {
        open--
      }
    },
  }
}

/** As Web Locks between the tabs of a browser. */
export function createTabs(): Exclusive {
  let last: Promise<unknown> = Promise.resolve()
  return (task) => {
    const turn = last.then(task)
    last = turn.catch(() => {})
    return turn
  }
}

export const createDatabase = () => openDatabase({ indexedDB: new IDBFactory(), IDBKeyRange })
export const createDevice = (role: Role = 'cashier', db = createDatabase(), now: () => number = Date.now) =>
  createLocalStore(db, { user: () => ({ username: 'mario', role }), now })

const answer = (reply: Reply, body: SyncRequest): Answer => (typeof reply === 'function' ? reply(body) : reply)
const isObject = (data: unknown) => typeof data === 'object' && data !== null

export function openApp(server: ReturnType<typeof createServer>, store: LocalStore = createDevice(), exclusive = createTabs()) {
  const clock = createClock()
  const sync = createSync({ send: server.send, store, exclusive, clock })
  sync.start()
  /** Waits until the app has nothing to do for exactly this long. */
  const idleFor = (ms: number) => vi.waitFor(() => expect(clock.waits()).toEqual([ms]), { interval: 1 })
  return { sync, store, clock, idleFor }
}

export const category = (id: number, name: string, position = id, active = true) => ({
  type: 'category',
  data: { id, name, position, active },
})
export const product = (id: number, name: string, price_cents = 100, more: Record<string, unknown> = {}) => ({
  type: 'product',
  data: { id, category_id: 1, name, price_cents, position: id, active: true, ...more },
})
export const news = (cursor: number, entries: unknown[] = [], more = false) => ({ data: { entries, cursor, more } })
export const drinks = news(3, [category(1, 'Bibite'), product(1, 'Acqua'), product(2, 'Birra', 450)])

export const listed = async (store: LocalStore) =>
  (await store.priceList()).map(({ name, products }) => [name, ...products.map((item) => `${item.name} ${item.priceCents}`)])
