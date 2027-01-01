import { describe, expect, test, vi } from 'vitest'
import type { ApiResult } from './api'
import type { Operation } from './operations'
import type { SyncRequest } from './sync'
import { category, createDatabase, createDevice, createServer, news, openApp, product, type Reply } from './sync-fakes'

const acqua = { productId: 1, name: 'Acqua', priceCents: 100, quantity: 2 }

async function openStand(orders: number) {
  const db = createDatabase()
  const store = createDevice('cashier', db)
  await store.openEvening(1)
  for (let number = 1; number <= orders; number++) {
    await store.confirmOrder({ id: crypto.randomUUID(), number, customer: `Cliente ${number}`, note: '', lines: [acqua] })
  }
  return { store, queue: () => db.queue.toArray() }
}

/** A server that answers as `reply` says, for as long as the test lasts, and what has reached it. */
function serve(reply: (operations: Operation[]) => Partial<ApiResult> | 'offline') {
  const arrived: string[] = []
  const answer = ({ cursor, operations = [] }: SyncRequest) => {
    const result = reply(operations)
    if (result !== 'offline' && (result.status ?? 200) === 200) {
      const { accepted = operations.map(({ id }) => id) } = (result.data ?? {}) as { accepted?: string[] }
      arrived.push(...accepted)
      return { ...result, data: { ...news(cursor).data, ...(result.data as object) } }
    }
    return result
  }
  return { server: createServer(...Array<Reply>(200).fill(answer)), arrived }
}

/** Lets this much time go by, each time the app has nothing to do: while it has, its waits are the limits of the attempt. */
async function live({ clock }: ReturnType<typeof openApp>, ms: number) {
  const idle = () =>
    vi.waitFor(() => {
      const [nap, ...others] = clock.waits()
      expect(others).toEqual([])
      expect([3000, 6000, 12_000, 15_000]).toContain(nap)
      return nap!
    }, { interval: 1 })
  for (const end = clock.now() + ms; clock.now() < end; ) clock.pass(await idle())
  await idle()
}

describe('a block that always fails', () => {
  test.each([500, 413, 502])('with a %i only one operation is to blame: the others get there, and it stays in the queue', async (status) => {
    const { store, queue } = await openStand(70)
    const all = await queue()
    const poison = all[20]!
    let broken = true
    const { server, arrived } = serve((operations) => (broken && operations.some(({ id }) => id === poison.id) ? { status } : {}))
    const app = openApp(server, store)
    await live(app, 90_000)

    expect(arrived).toHaveLength(70)
    expect(arrived).not.toContain(poison.id)
    expect(await queue()).toEqual([poison])
    expect(app.sync.status.value).toBe('failing')

    broken = false
    await live(app, 30_000)
    expect(await queue()).toEqual([])
    expect(app.sync.status.value).toBe('online')
  })

  test('with two of them, the new orders still leave, and the closing waits until both have been tried again', async () => {
    const { store, queue } = await openStand(10)
    const all = await queue()
    const poison = [all[3]!.id, all[7]!.id]
    const evening = (await store.evening())!
    await store.closeEvening(evening.id, await store.unfinished(evening.id))
    const closing = (await queue()).at(-1)!.id
    const { server, arrived } = serve((operations) => (operations.some(({ id }) => poison.includes(id)) ? { status: 500 } : {}))
    const app = openApp(server, store)
    await live(app, 300_000)

    expect(arrived).toHaveLength(10)
    expect(arrived.at(-1)).toBe(closing)
    // Once all the others are there, each of the two has another chance before the closing leaves.
    const good = server.sent.filter((sent) => !sent.some(({ id }) => poison.includes(id)))
    const leaving = good.findIndex((sent) => sent.some(({ id }) => id === closing))
    expect(good[leaving]).toHaveLength(1)
    const between = server.sent.slice(server.sent.indexOf(good[leaving - 1]!) + 1, server.sent.indexOf(good[leaving]!))
    expect(between.map((sent) => sent.map(({ id }) => id)).sort()).toEqual(poison.map((id) => [id]).sort())
    expect((await queue()).map(({ id }) => id).sort()).toEqual([...poison].sort())
  })

  test.each([
    ['one page', 100],
    ['many pages', 1],
  ])('the one left alone in the queue does not keep the news out, be they %s, nor asks more often', async (_case, size) => {
    const { store, queue } = await openStand(1)
    const [evening, poison] = await queue()
    let broken = true
    const log = Array.from({ length: 5 }, (_, index) => product(index + 1, `Voce ${index + 1}`))
    let requests = 0
    let empty = 0
    const server = createServer(...Array<Reply>(2000).fill(({ cursor, operations = [] }) => {
      requests++
      if (operations.length === 0) empty++
      if (broken && operations.some(({ id }) => id === poison!.id)) return { status: 500 }
      const page = log.slice(cursor, cursor + size)
      return news(cursor + page.length, page, cursor + page.length < log.length)
    }))
    const app = openApp(server, store)
    await live(app, 120_000)
    expect(await queue()).toEqual([poison])
    expect(server.sent.flat()).toContainEqual(evening)

    log.push(product(6, 'Novità'), product(7, 'Altra'))
    requests = empty = 0
    await live(app, 600_000)
    expect((await store.syncState()).cursor).toBe(7)
    // One every 15 seconds, and one more for each further page.
    expect(requests).toBeLessThanOrEqual(42)
    expect(empty).toBeGreaterThan(15)
    expect(requests - empty).toBeGreaterThan(15)
    expect(app.sync.status.value).toBe('failing')
    expect(await queue()).toEqual([poison])

    broken = false
    await live(app, 30_000)
    expect(await queue()).toEqual([])
    expect(app.sync.status.value).toBe('online')
  })

  test('with one that always fails, all can be received again after a 409, even in many pages', async () => {
    const { store, queue } = await openStand(1)
    const [evening, poison] = await queue()
    const log: unknown[] = [category(1, 'Bibite'), product(1, 'Acqua'), product(2, 'Birra'), { type: 'operation', data: evening }]
    let lost = false
    const server = createServer(...Array<Reply>(2000).fill(({ cursor, operations = [] }) => {
      if (operations.some(({ id }) => id === poison!.id)) return { status: 500 }
      if (lost && cursor > log.length) return { status: 409 }
      const base = lost ? 0 : 10
      const at = Math.max(cursor - base, 0)
      return news(base + at + (at < log.length ? 1 : 0), log.slice(at, at + 1), at + 1 < log.length)
    }))
    const app = openApp(server, store)
    await live(app, 120_000)
    expect((await store.syncState()).cursor).toBe(14)
    lost = true
    await live(app, 120_000)
    expect((await store.syncState()).cursor).toBe(4)
    expect(await store.doubtsServer()).toBe(false)
    expect(await queue()).toEqual([poison])
  })

  test.each([
    ['of a page', null],
    ['with a message of its own', { message: 'Forbidden' }],
    ['of a firewall', { success: false, errors: [] }],
  ])('a 403 that is not ours, %s, is about that order and not about the session', async (_case, data) => {
    const { store, queue } = await openStand(10)
    const poison = (await queue())[4]!
    const { server, arrived } = serve((operations) => (operations.some(({ id }) => id === poison.id) ? { status: 403, data } : {}))
    const app = openApp(server, store)
    await live(app, 120_000)
    expect(arrived).toHaveLength(10)
    expect(await queue()).toEqual([poison])
    expect(app.sync.status.value).toBe('failing')
  })

  test('our own 403 is about the session: the queue waits as it is', async () => {
    const { store, queue } = await openStand(10)
    const all = await queue()
    const { server } = serve(() => ({ status: 403, data: { message: '' } }))
    const app = openApp(server, store)
    await live(app, 600_000)
    expect(app.sync.status.value).toBe('signed-out')
    expect(await queue()).toEqual(all)
    expect(server.sent.every((sent) => sent.length === 11)).toBe(true)
  })

  test.each<[string, Partial<ApiResult> | 'offline']>([
    ['no network', 'offline'],
    ['a broken server', { status: 500 }],
    ['too many requests', { status: 429 }],
    ['a token that is always expired', { status: 419 }],
    ['an expired session', { status: 401 }],
    ['the login page of a Wi-Fi', { status: 200, data: '<h1>Accedi</h1>' }],
  ])('with %s for hours nothing is taken out, and then all leaves in the order it was made', async (_case, trouble) => {
    const { store, queue } = await openStand(60)
    const all = (await queue()).map(({ id }) => id)
    let down = true
    const arrived: string[] = []
    const answer = ({ cursor, operations = [] }: SyncRequest) => {
      if (down) return trouble === 'offline' ? trouble : { ...trouble }
      arrived.push(...operations.map(({ id }) => id))
      return news(cursor)
    }
    const app = openApp(createServer(...Array<Reply>(2000).fill(answer)), store)
    await live(app, 2 * 3_600_000)
    expect((await queue()).map(({ id }) => id)).toEqual(all)

    down = false
    await live(app, 30_000)
    expect(arrived).toEqual(all)
    expect(app.sync.status.value).toBe('online')
  })

  test('operations the server cannot save do not hide those that come after them', async () => {
    const { store, queue } = await openStand(80)
    const stuck = new Set((await queue()).slice(0, 55).map(({ id }) => id))
    const { server, arrived } = serve((operations) => ({ data: { accepted: operations.map(({ id }) => id).filter((id) => !stuck.has(id)) } }))
    const app = openApp(server, store)
    await live(app, 6000)
    expect(arrived).toHaveLength(26)

    stuck.clear()
    await live(app, 30_000)
    expect(await queue()).toEqual([])
  })
})
