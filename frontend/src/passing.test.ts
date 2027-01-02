import { effectScope, watch } from 'vue'
import { describe, expect, test, vi } from 'vitest'
import { createPassing } from './passing'
import type { SyncRequest } from './sync'
import { category, createDevice, createServer, news, openApp, product, type Reply } from './sync-fakes'

test('the other device has something only once it has saved the log up to where this one knew it was there', () => {
  const follow = createPassing()
  expect(follow(['a'], { mine: 7, theirs: 6 })).toEqual([])
  // The log goes on: what counts for each is where it was at the time.
  expect(follow(['a', 'b'], { mine: 9, theirs: 6 })).toEqual([])
  expect(follow(['a', 'b'], { mine: 9, theirs: 7 })).toEqual(['a'])
  expect(follow(['a', 'b'], { mine: 9, theirs: 8 })).toEqual(['a'])
  expect(follow(['a', 'b'], { mine: 9, theirs: 9 })).toEqual(['a', 'b'])
})

test('in doubt it does not: up to where either has got is not known, and after a restart everything starts again', () => {
  const follow = createPassing()
  expect(follow(['a'], { mine: 7, theirs: null })).toEqual([])
  expect(follow(['a'], { mine: null, theirs: 99 })).toEqual([])
  // What was known of the log before may be of another one.
  expect(follow(['a'], { mine: 12, theirs: 11 })).toEqual([])
  expect(createPassing()(['a'], { mine: 20, theirs: 12 })).toEqual([])
})

test('what the server may have lost starts again', () => {
  const follow = createPassing()
  follow(['a'], { mine: 7, theirs: 6 })
  follow([], { mine: 7, theirs: 7 })
  expect(follow(['a'], { mine: 9, theirs: 8 })).toEqual([])
})

describe('a load of the operator', () => {
  const list = [category(1, 'Bibite'), product(1, 'Acqua')]

  /** What is left for the QR after each answer. `cursor` is that of the cashier at work: undefined if the server does not say it. */
  async function open() {
    const store = createDevice('operator')
    const server = createServer(news(2, list))
    const { sync, clock, idleFor } = openApp(server, store)
    await idleFor(3000)
    const follow = createPassing()
    let settled = Promise.resolve()
    effectScope().run(() => watch(sync.reach, (reach) => (settled = store.stockToPass().then(({ onServer }) => store.passStock(follow(onServer, reach)))), { flush: 'sync' }))
    await store.loadStock(1, 20)
    return async (...replies: Reply[]) => {
      server.replies.push(...replies)
      clock.pass(3000)
      await vi.waitFor(() => expect(server.replies).toEqual([]))
      await idleFor(3000)
      await settled
      return (await store.stockToPass()).operations.length
    }
  }
  const sent = (cursor: number, cashier_cursor: unknown, more: object = {}): Reply => ({ operations = [] }: SyncRequest) =>
    ({ data: { ...news(cursor, operations.map((data) => ({ type: 'operation', data }))).data, cashier_cursor, cashier_seen_ago: 0, ...more } })
  const quiet = (cursor: number, cashier_cursor?: unknown): Reply => ({ data: { ...news(cursor).data, cashier_cursor, cashier_seen_ago: 0 } })

  test('stays in the QR while the cashier asks and the answers are lost, and leaves it once the cashier has it', async () => {
    const left = await open()
    expect(await left(sent(3, 2))).toBe(1)
    for (let round = 0; round < 5; round++) expect(await left(quiet(3, 2))).toBe(1)
    expect(await left(quiet(3, 3))).toBe(0)
  })

  test('stays in the QR if the server does not say up to where the cashier has got, or says nonsense', async () => {
    const left = await open()
    expect(await left(sent(3, 2))).toBe(1)
    for (const cursor of [undefined, null, 'x', -1, 3.5]) expect(await left(quiet(3, cursor))).toBe(1)
    expect(await left(quiet(3, 3))).toBe(0)
  })

  test('stays in the QR while there are other pages to receive: where the log ends is not known yet', async () => {
    const left = await open()
    const more: Reply = ({ operations = [] }) => ({ data: { ...news(3, operations.map((data) => ({ type: 'operation', data })), true).data, cashier_cursor: 3 } })
    expect(await left(more, quiet(3))).toBe(1)
    expect(await left(quiet(3, 2))).toBe(1)
    expect(await left(quiet(3, 3))).toBe(0)
  })

  test('stays in the QR while the server has lost it, whatever the cashier had before', async () => {
    const left = await open()
    expect(await left(sent(3, 2))).toBe(1)
    // The log is received again, and the load is sent again: now it is further on.
    expect(await left({ status: 409 }, { data: { ...news(2, list).data, cashier_cursor: 5 } }, sent(6, 5))).toBe(1)
    expect(await left(quiet(6, 5))).toBe(1)
    expect(await left(quiet(6, 6))).toBe(0)
  })
})
