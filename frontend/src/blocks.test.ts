import { describe, expect, test, vi } from 'vitest'
import type { ApiResult } from './api'
import type { Operation } from './operations'
import type { SyncRequest } from './sync'
import { createDatabase, createDevice, createServer, news, openApp, type Reply } from './sync-fakes'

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
    const tries = server.sent.slice(0, server.sent.findIndex((sent) => sent.some(({ id }) => id === closing) && sent.length === 1))
    for (const id of poison) expect(tries.filter((sent) => sent.length === 1 && sent[0]!.id === id).length).toBeGreaterThan(1)
    expect((await queue()).map(({ id }) => id).sort()).toEqual([...poison].sort())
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
