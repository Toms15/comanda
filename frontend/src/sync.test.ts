// Dexie's live queries run only where `indexedDB` is global, as in a browser. Each test still has a database of its own.
import 'fake-indexeddb/auto'
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb'
import { describe, expect, test, vi } from 'vitest'
import { effectScope } from 'vue'
import type { ApiResult } from './api'
import type { Clock } from './clock'
import { useLive } from './live'
import { createLocalStore, openDatabase, type LocalStore } from './local-store'
import { createSync, type Exclusive } from './sync'

type Reply = Partial<ApiResult> | 'offline' | 'silent' | Promise<Partial<ApiResult>>

/** Time moves only when the test says so. */
function createClock() {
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

/** Answers with the replies in order, then with nothing new. */
function createServer(...replies: Reply[]) {
  const cursors: number[] = []
  let open = 0
  let mostOpen = 0
  return {
    replies,
    cursors,
    open: () => open,
    mostOpen: () => mostOpen,
    async send({ cursor }: { cursor: number }, signal: AbortSignal): Promise<ApiResult> {
      cursors.push(cursor)
      mostOpen = Math.max(mostOpen, ++open)
      try {
        const reply = await (replies.shift() ?? news(cursor))
        if (reply === 'offline') throw new TypeError('Failed to fetch')
        if (reply === 'silent') {
          return await new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
        }
        return { status: 200, data: null, retryAfter: null, ...reply }
      } finally {
        open--
      }
    },
  }
}

/** As Web Locks between the tabs of a browser. */
function createTabs(): Exclusive {
  let last: Promise<unknown> = Promise.resolve()
  return (task) => {
    const turn = last.then(task)
    last = turn.catch(() => {})
    return turn
  }
}

const createDevice = () => createLocalStore(openDatabase({ indexedDB: new IDBFactory(), IDBKeyRange }))

function openApp(server: ReturnType<typeof createServer>, store: LocalStore = createDevice(), exclusive = createTabs()) {
  const clock = createClock()
  const sync = createSync({ send: server.send, store, exclusive, clock })
  sync.start()
  /** Waits until the app has nothing to do for exactly this long. */
  const idleFor = (ms: number) => vi.waitFor(() => expect(clock.waits()).toEqual([ms]), { interval: 1 })
  return { sync, store, clock, idleFor }
}

const category = (id: number, name: string, position = id, active = true) => ({
  type: 'category',
  data: { id, name, position, active },
})
const product = (id: number, name: string, price_cents = 100, more: Record<string, unknown> = {}) => ({
  type: 'product',
  data: { id, category_id: 1, name, price_cents, position: id, active: true, ...more },
})
const news = (cursor: number, entries: unknown[] = [], more = false) => ({ data: { entries, cursor, more } })
const drinks = news(3, [category(1, 'Bibite'), product(1, 'Acqua'), product(2, 'Birra', 450)])

const listed = async (store: LocalStore) =>
  (await store.priceList()).map(({ name, products }) => [name, ...products.map((item) => `${item.name} ${item.priceCents}`)])

describe('receiving the price list', () => {
  test('it is saved on the device, and is still there with no network', async () => {
    const { sync, store, clock, idleFor } = openApp(createServer(drinks))
    await idleFor(3000)
    const syncedAt = clock.now()

    expect(sync.status.value).toBe('online')
    sync.stop()

    const reopened = openApp(createServer('offline'), store)
    await reopened.idleFor(3000)
    expect(reopened.sync.status.value).toBe('offline')
    expect(await listed(store)).toEqual([['Bibite', 'Acqua 100', 'Birra 450']])
    expect(await store.syncState()).toEqual({ cursor: 3, syncedAt })
  })

  test('only active products of active categories are on sale, in the order of the admin', async () => {
    const { store, idleFor } = openApp(
      createServer(
        news(9, [
          category(1, 'Bibite', 2),
          category(2, 'Panini', 1),
          category(3, 'Dolci', 3, false),
          category(4, 'Vuota', 4),
          product(1, 'Acqua', 100, { position: 2 }),
          product(2, 'Birra', 450, { position: 1 }),
          product(3, 'Cola', 300, { active: false }),
          product(4, 'Crostata', 300, { category_id: 3 }),
          product(5, 'Salamella', 550, { category_id: 2 }),
        ]),
      ),
    )
    await idleFor(3000)

    expect(await listed(store)).toEqual([
      ['Panini', 'Salamella 550'],
      ['Bibite', 'Birra 450', 'Acqua 100'],
    ])
  })

  test('changes replace what was there, the latest one last', async () => {
    const { store, clock, idleFor } = openApp(createServer(drinks, news(5, [product(1, 'Acqua', 120), product(1, 'Acqua', 150)])))
    await idleFor(3000)
    clock.pass(3000)
    await idleFor(3000)

    expect(await listed(store)).toEqual([['Bibite', 'Acqua 150', 'Birra 450']])
  })

  test('the following pages are requested at once', async () => {
    const server = createServer(news(1, [category(1, 'Bibite')], true), news(2, [product(1, 'Acqua')], true), news(3, [product(2, 'Birra')]))
    const { store, idleFor } = openApp(server)
    await idleFor(3000)

    expect(server.cursors).toEqual([0, 1, 2])
    expect(await listed(store)).toEqual([['Bibite', 'Acqua 100', 'Birra 100']])
  })

  test('after an interruption between two pages it resumes from the last one saved', async () => {
    const server = createServer(news(1, [category(1, 'Bibite')], true), 'offline')
    const { store, idleFor } = openApp(server)
    await idleFor(3000)

    expect(await store.syncState()).toEqual({ cursor: 1, syncedAt: null })
    const reopened = createServer()
    await openApp(reopened, store).idleFor(3000)
    expect(reopened.cursors).toEqual([1])
  })
})

describe('rhythm', () => {
  test('every 3 seconds, slowing down to 15 while it fails', async () => {
    const server = createServer(drinks, ...Array<Reply>(6).fill('offline'))
    const { sync, clock, idleFor } = openApp(server)

    for (const wait of [3000, 3000, 6000, 12_000, 15_000, 15_000, 15_000]) {
      await idleFor(wait)
      clock.pass(wait)
    }
    await idleFor(3000)

    expect(sync.status.value).toBe('online')
    expect(server.cursors).toEqual([0, 3, 3, 3, 3, 3, 3, 3])
  })

  test('a request that never ends is given up, and the next one starts', async () => {
    const server = createServer('silent')
    const { sync, clock, idleFor } = openApp(server)
    await vi.waitFor(() => expect(server.open()).toBe(1))
    expect(sync.status.value).toBe('waiting')

    clock.pass(10_000)
    await idleFor(3000)
    expect(sync.status.value).toBe('offline')
    expect(server.open()).toBe(0)

    clock.pass(3000)
    await idleFor(3000)
    expect(sync.status.value).toBe('online')
  })

  test('back in the foreground it starts at once, dropping a request left hanging', async () => {
    const server = createServer(drinks, 'silent')
    const { sync, clock, idleFor } = openApp(server)
    await idleFor(3000)
    clock.pass(3000)
    await vi.waitFor(() => expect(server.open()).toBe(1))

    sync.stop()
    expect(sync.status.value).toBe('waiting')
    // Aborted by the stop itself: no time has passed.
    await vi.waitFor(() => expect(server.open()).toBe(0))
    clock.pass(60_000)
    expect(server.cursors).toHaveLength(2)

    sync.start()
    await idleFor(3000)
    expect(sync.status.value).toBe('online')
    expect(server.cursors).toHaveLength(3)
    expect(server.mostOpen()).toBe(1)
  })

  test('two tabs, or two starts, never sync at the same time', async () => {
    const answers: (() => void)[] = []
    const slow = () => new Promise<Partial<ApiResult>>((resolve) => answers.push(() => resolve(news(0))))
    const server = createServer(slow(), slow(), slow())
    const tabs = createTabs()
    const store = createDevice()
    const first = openApp(server, store, tabs)
    const second = openApp(server, store, tabs)
    second.sync.start()

    await vi.waitFor(() => expect(server.open()).toBe(1))
    for (const answer of answers) answer()
    await first.idleFor(3000)
    await second.idleFor(3000)
    expect(server.mostOpen()).toBe(1)
  })
})

describe('when the server no longer knows the cursor', () => {
  const restored = (more = false) => news(2, [category(1, 'Bibite'), product(3, 'Cola', 300)], more)
  const conflict = { status: 409 }

  test('the price list is rebuilt from the beginning, at once', async () => {
    const server = createServer(drinks, conflict, restored(true), news(4, [product(4, 'Tè', 200)]))
    const { sync, store, clock, idleFor } = openApp(server)
    await idleFor(3000)
    clock.pass(3000)
    await idleFor(3000)

    expect(sync.status.value).toBe('online')
    expect(server.cursors).toEqual([0, 3, 0, 2])
    // What the server no longer has is gone.
    expect(await listed(store)).toEqual([['Bibite', 'Cola 300', 'Tè 200']])
    expect(await store.syncState()).toEqual({ cursor: 4, syncedAt: clock.now() })
  })

  test('until the new one has arrived whole, the old one stays and nobody reads «Online»', async () => {
    let answer = (_reply: Partial<ApiResult>) => {}
    const server = createServer(drinks, conflict, restored(true), new Promise((resolve) => (answer = resolve)))
    const { sync, store, clock, idleFor } = openApp(server)
    await idleFor(3000)
    clock.pass(3000)
    await vi.waitFor(() => expect(server.cursors).toEqual([0, 3, 0, 2]))

    expect(sync.status.value).toBe('waiting')
    expect(await listed(store)).toEqual([['Bibite', 'Acqua 100', 'Birra 450']])
    sync.stop()
    answer(news(4))

    // Interrupted there, it starts over.
    const reopened = createServer(conflict, restored())
    await openApp(reopened, store).idleFor(3000)
    expect(reopened.cursors).toEqual([3, 0])
    expect(await listed(store)).toEqual([['Bibite', 'Cola 300']])
  })

  test.each<[string, Reply]>([
    ['refuses every cursor', conflict],
    ['has lost the price list too', news(0)],
  ])('a server that %s is reported, without insisting nor losing the price list', async (_case, reply) => {
    const server = createServer(drinks, conflict, reply, conflict, reply)
    const { sync, store, clock, idleFor } = openApp(server)
    await idleFor(3000)

    clock.pass(3000)
    await vi.waitFor(() => expect(sync.status.value).toBe('failing'))
    await idleFor(3000)
    clock.pass(3000)
    await idleFor(6000)

    expect(sync.status.value).toBe('failing')
    expect(server.cursors).toEqual([0, 3, 0, 3, 0])
    expect(await listed(store)).toEqual([['Bibite', 'Acqua 100', 'Birra 450']])
  })

  test('what this device has queued is never touched', async () => {
    const db = openDatabase({ indexedDB: new IDBFactory(), IDBKeyRange })
    await db.queue.bulkAdd([{ uuid: 'a' }, { uuid: 'b' }])
    const { store, clock, idleFor } = openApp(createServer(drinks, conflict, restored()), createLocalStore(db))
    await idleFor(3000)
    clock.pass(3000)
    await idleFor(3000)

    expect(await listed(store)).toEqual([['Bibite', 'Cola 300']])
    expect(await db.queue.toArray()).toEqual([{ uuid: 'a' }, { uuid: 'b' }])
  })
})

describe('when something is wrong', () => {
  test('a local database that did not open is opened again, and the screens recover too', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const indexedDB = new IDBFactory()
    const open = indexedDB.open.bind(indexedDB)
    let broken = true
    indexedDB.open = (...args) => {
      if (broken) throw new DOMException('Internal error opening backing store', 'UnknownError')
      return open(...args)
    }
    const store = createLocalStore(openDatabase({ indexedDB, IDBKeyRange }))
    const scope = effectScope()
    const shown = scope.run(() => useLive(store.priceList, 5))!
    const { sync, clock, idleFor } = openApp(createServer(drinks), store)
    await idleFor(3000)
    expect(sync.status.value).toBe('storage')

    broken = false
    clock.pass(3000)
    await idleFor(3000)
    expect(sync.status.value).toBe('online')
    await vi.waitFor(() => expect(shown.value).toHaveLength(1))
    scope.stop()
  })

  test.each<[string, Reply]>([
    ['a hotspot page', {}],
    ['another shape', { data: { hello: 'world' } }],
    ['a price that is not in whole cents', news(4, [product(1, 'Acqua', 1.5)])],
    ['a product without its name', news(4, [{ type: 'product', data: { id: 1 } }])],
    ['one good entry and one unknown', news(5, [product(1, 'Acqua', 999), { type: 'discount', data: {} }])],
    ['a cursor that goes back', news(1)],
    ['more pages but the same cursor', news(3, [], true)],
  ])('%s changes nothing on the device and is reported', async (_case, reply) => {
    const { sync, store, clock, idleFor } = openApp(createServer(drinks, reply))
    await idleFor(3000)
    const before = await store.syncState()
    clock.pass(3000)
    await vi.waitFor(() => expect(sync.status.value).toBe('invalid'))

    expect(await listed(store)).toEqual([['Bibite', 'Acqua 100', 'Birra 450']])
    expect(await store.syncState()).toEqual(before)

    await idleFor(3000)
    clock.pass(3000)
    await idleFor(3000)
    expect(sync.status.value).toBe('online')
  })

  test.each([
    [401, 'signed-out'],
    [403, 'signed-out'],
    [500, 'failing'],
    [503, 'failing'],
  ])('a %i keeps the data and is reported as %s', async (status, expected) => {
    const { sync, store, clock, idleFor } = openApp(createServer(drinks, { status }))
    await idleFor(3000)
    clock.pass(3000)
    await vi.waitFor(() => expect(sync.status.value).toBe(expected))

    expect(await listed(store)).toEqual([['Bibite', 'Acqua 100', 'Birra 450']])
  })

  test('a page that arrives after another tab has moved on is discarded', async () => {
    let answer = (_reply: Partial<ApiResult>) => {}
    const server = createServer(new Promise((resolve) => (answer = resolve)))
    const { store, idleFor } = openApp(server)
    await vi.waitFor(() => expect(server.open()).toBe(1))

    await openApp(createServer(news(7, [category(1, 'Bibite'), product(1, 'Acqua', 200)])), store).idleFor(3000)
    answer(drinks)
    await idleFor(3000)

    expect(await listed(store)).toEqual([['Bibite', 'Acqua 200']])
    expect((await store.syncState()).cursor).toBe(7)
  })

  test.each<[string, () => Promise<never>]>([
    ['refuses to save', () => Promise.reject(new Error('QuotaExceeded'))],
    ['never finishes saving', () => new Promise(() => {})],
  ])('a device that %s is reported, and tries again', async (_case, fail) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const device = createDevice()
    let broken = true
    const store: LocalStore = { ...device, applyPage: (...page) => (broken ? fail() : device.applyPage(...page)) }
    const server = createServer(drinks, drinks)
    const { sync, clock, idleFor } = openApp(server, store)
    await vi.waitFor(() => expect(server.cursors.length - server.open()).toBe(1))
    await vi.waitFor(() => {
      if (sync.status.value === 'waiting') clock.pass(10_000)
      expect(sync.status.value).toBe('storage')
    })

    broken = false
    await idleFor(3000)
    clock.pass(3000)
    await idleFor(3000)
    expect(sync.status.value).toBe('online')
    expect(await listed(store)).toHaveLength(1)
  })
})
