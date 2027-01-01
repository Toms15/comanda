import { Dexie } from 'dexie'
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb'
import { describe, expect, test, vi } from 'vitest'
import malformedExamples from '../../shared/malformed-operations.json'
import mergeCases from '../../shared/merge-cases.json'
import { addOne, addProduct, countOf, followPriceList, inCart, removeOne, totalCents, type Line } from './cart'
import { changeFor } from './change'
import { openDatabase, type LocalStore } from './local-store'
import { currentEvening, lastChange, type Order } from './merge'
import { readSlip, typeDigit } from './numbering'
import { ownersOf, sameNameOrders } from './open-orders'
import { cancelId, type Operation, type OrderStatus } from './operations'
import { category, createDatabase, createDevice, createServer, createTabs, drinks, news, openApp, product } from './sync-fakes'

const acqua = { productId: 1, name: 'Acqua', priceCents: 100, quantity: 2 }
const birra = { productId: 2, name: 'Birra', priceCents: 450, quantity: 1 }
const uuid = () => crypto.randomUUID() as string

/** Confirms as the screen does: with the number it shows. */
async function confirm(store: LocalStore, customer = 'Mario', lines: Line[] = [acqua], id = uuid(), note = '') {
  await store.confirmOrder({ id, number: (await store.evening())!.nextNumber, customer, note, lines })
  return id
}
const entry = (data: unknown) => ({ type: 'operation', data })
const summary = async (store: LocalStore) => (await store.orders()).map(({ number, customer }) => `${number} ${customer}`)

/** A cashier's device with an evening open, and what is in its queue. */
async function openStand(firstNumber = 1) {
  const db = createDatabase()
  let time = Date.UTC(2026, 7, 14, 18)
  const store = createDevice('cashier', db, () => ++time)
  await store.openEvening(firstNumber)
  const queue = () => db.queue.toArray()
  return { db, store, queue }
}

/** The malformed examples: a valid operation with something set to a wrong value or left out. */
const malformed = (malformedExamples.cases as { name: string; base: string; set?: object; unset?: string[]; repeat_line?: number }[]).map(
  ({ name, base, set = {}, unset = [], repeat_line }) => {
    const operation = structuredClone(malformedExamples.bases[base as 'order'])
    const change = (path: string, value?: unknown) => {
      const keys = path.split('.')
      const last = keys.pop()!
      const owner = keys.reduce<any>((item, key) => item[key], operation)
      if (value === undefined) delete owner[last]
      else owner[last] = value
    }
    for (const [path, value] of Object.entries(set)) change(path, value)
    for (const path of unset) change(path)
    if (repeat_line) operation.data.lines = Array(repeat_line).fill(operation.data.lines[0])
    return { name, operation }
  },
)

function permutations<T>(items: T[]): T[][] {
  if (items.length < 2) return [items]
  return items.flatMap((item, index) => permutations(items.toSpliced(index, 1)).map((rest) => [item, ...rest]))
}

test.each(Object.entries(malformedExamples.bases))('the operation the malformed ones start from is understood: %s', async (_name, valid) => {
  const { sync } = openApp(createServer(news(1, [entry(valid)])), createDevice())
  await vi.waitFor(() => expect(sync.status.value).toBe('online'))
})

describe('evening', () => {
  test('is opened on the device alone, with the first slip', async () => {
    const { store, queue } = await openStand(41)

    expect(await store.evening()).toMatchObject({ nextNumber: 41 })
    expect(await queue()).toMatchObject([{ type: 'evening.open', author: 'cashier', data: { first_number: 41 } }])
  })

  test('a second tap, or another tab, does not open a second one', async () => {
    const { store, queue } = await openStand(41)
    await Promise.all([store.openEvening(41), store.openEvening(7)])

    expect(await store.evening()).toMatchObject({ nextNumber: 41 })
    expect(await queue()).toHaveLength(1)
  })

  test.each([0, 1.5, -1, NaN, 1_000_000])('the first slip cannot be %d', async (number) => {
    const store = createDevice()
    await expect(store.openEvening(number)).rejects.toThrow()
    expect(await store.evening()).toBeNull()
    expect(await store.queued()).toBe(0)
  })
})

describe('closing the evening', () => {
  /** With whatever is unfinished, as the cashier does with «Chiudi lo stesso». */
  const close = async (store: LocalStore) => {
    const { id } = (await store.evening())!
    return store.closeEvening(id, await store.unfinished(id))
  }
  const receive = async (store: LocalStore, ...operations: unknown[]) => {
    const { cursor } = await store.syncState()
    const app = openApp(createServer(news(cursor + operations.length, operations.map(entry))), store)
    await app.idleFor(3000)
    app.sync.stop()
  }
  const opening = (at: number, first_number = 1) => ({ id: uuid(), type: 'evening.open', author: 'cashier', device: uuid(), at, data: { first_number } })
  const change = (kind: 'close' | 'reopen', evening_id: string, sequence: number, at = 1) =>
    ({ id: uuid(), type: `evening.${kind}`, author: 'cashier', device: uuid(), at, data: { evening_id, sequence } })

  test('is saved on the device alone and sent after the orders, which stay in sight', async () => {
    const { store, queue } = await openStand(41)
    await confirm(store)
    const { id } = (await store.evening())!
    expect(await close(store)).toBe(true)

    expect(await store.evening()).toBeNull()
    expect(await store.closedEvening()).toMatchObject({ id, orders: 1, nextNumber: 42 })
    expect(await summary(store)).toEqual(['41 Mario'])
    expect((await queue()).map(({ type }) => type)).toEqual(['evening.open', 'order.create', 'evening.close'])
    expect((await queue())[2]!.data).toEqual({ evening_id: id, sequence: 1 })
  })

  test('tells what is unfinished, each apart, and never prevents it', async () => {
    const { db, store } = await openStand()
    const [, , cancelled] = [await confirm(store), await confirm(store), await confirm(store)]
    await store.cancelOrder(cancelled!, 'new', { restock: false, reason: '', money: null })
    const [operation] = await db.queue.toArray()
    await db.refused.put({ id: uuid(), reason: 'malformed', operation: operation! })
    const { id } = (await store.evening())!
    const before = { open: 2, toVerify: 0, queued: 5, refused: 1, doubtful: false, another: false }
    expect(await store.unfinished(id)).toEqual(before)

    // Delivered by an operator who did not know, while the cashier is reading.
    await receive(store, { id: uuid(), type: 'order.status', author: 'operator', device: uuid(), at: 1, data: { order_id: cancelled, status: 'delivered', sequence: 1 } })
    expect(await store.unfinished(id)).toEqual({ ...before, toVerify: 1, queued: 0 })
    expect(await store.closeEvening(id, before)).toBe(false)
    expect(await store.evening()).toMatchObject({ id })
    expect(await store.queued()).toBe(0)
    expect(await close(store)).toBe(true)
  })

  test('a second tap, or another tab, closes it once', async () => {
    const { db, store, queue } = await openStand()
    const { id } = (await store.evening())!
    const seen = await store.unfinished(id)
    expect(await Promise.all([store.closeEvening(id, seen), createDevice('cashier', db).closeEvening(id, seen)])).toEqual([true, false])
    expect(await queue()).toHaveLength(2)
  })

  test('with an order being confirmed at the same moment, either the order is in or nothing is saved', async () => {
    const { store } = await openStand()
    const { id } = (await store.evening())!
    const seen = await store.unfinished(id)
    const order = { id: uuid(), number: 1, customer: 'Mario', note: '', lines: [acqua] }
    const [, closed] = await Promise.all([store.confirmOrder(order), store.closeEvening(id, seen)])
    expect(closed).toBe(false)

    const again = await store.unfinished(id)
    const [done, late] = await Promise.allSettled([store.closeEvening(id, again), store.confirmOrder({ ...order, id: uuid(), number: 2 })])
    expect([done, late.status]).toEqual([{ status: 'fulfilled', value: true }, 'rejected'])
    expect(await summary(store)).toEqual(['1 Mario'])
  })

  test('by mistake: it is reopened, with the same id, orders and numbers, as many times as needed', async () => {
    const { store, queue } = await openStand(57)
    await confirm(store)
    await store.confirmOrder({ id: uuid(), number: 1, customer: 'Anna', note: '', lines: [acqua] })
    const { id } = (await store.evening())!
    for (let i = 0; i < 2; i++) {
      await close(store)
      expect(await store.reopenEvening(id)).toBe(true)
      expect(await store.reopenEvening(id)).toBe(false)
    }
    expect(await store.evening()).toEqual({ id, nextNumber: 2 })
    expect(await store.closedEvening()).toBeNull()
    expect((await queue()).slice(3).map(({ type, data }) => [type, (data as { sequence: number }).sequence])).toEqual([
      ['evening.close', 1], ['evening.reopen', 2], ['evening.close', 3], ['evening.reopen', 4],
    ])
  })

  test('the next one goes on from the last slip used, even after a correction, and can start elsewhere', async () => {
    const { store } = await openStand(57)
    await confirm(store)
    await store.confirmOrder({ id: uuid(), number: 3, customer: 'Anna', note: '', lines: [acqua] })
    await close(store)
    expect((await store.closedEvening())!.nextNumber).toBe(4)
    await store.openEvening(100)
    expect(await store.evening()).toMatchObject({ nextNumber: 100 })
    // With no orders at all, its own first slip has not been used.
    await close(store)
    expect((await store.closedEvening())!.nextNumber).toBe(100)
  })

  test('also on a device that has only received them, and after the last number there is', async () => {
    const { store, queue } = await openStand(999_998)
    await confirm(store)
    await confirm(store)
    await close(store)
    expect((await store.closedEvening())!.nextNumber).toBe(1)
    const other = createDevice()
    await receive(other, ...(await queue()))
    expect((await other.closedEvening())!.nextNumber).toBe(1)
  })

  test('only the last one is reopened, and only if no other is open', async () => {
    const { store } = await openStand()
    const first = (await store.evening())!.id
    await close(store)
    await store.openEvening(1)
    const second = (await store.evening())!.id
    expect(await store.reopenEvening(first)).toBe(false)
    await close(store)
    expect(await store.reopenEvening(first)).toBe(false)
    expect(await store.reopenEvening(second)).toBe(true)
  })

  test('the evening opened last is the last one even if the clock has gone back', async () => {
    let now = 2_000_000
    const store = createDevice('cashier', createDatabase(), () => now)
    await store.openEvening(1)
    await close(store)
    now = 1_000_000
    await store.openEvening(50)
    const { id } = (await store.evening())!
    await close(store)
    expect(await store.closedEvening()).toMatchObject({ id })
  })

  test('two devices that could not talk leave two evenings open: all see the last one, and closing it brings the other back', async () => {
    const [first, second] = [opening(1000), opening(2000, 50)]
    for (const arrival of permutations([first, second])) {
      const store = createDevice()
      await receive(store, ...arrival)
      expect(await store.evening()).toEqual({ id: second.id, nextNumber: 50 })
      expect(await store.unfinished(second.id)).toMatchObject({ another: true })
      expect(await store.reopenEvening(first.id)).toBe(false)
      await close(store)
      expect(await store.evening()).toEqual({ id: first.id, nextNumber: 1 })
      await close(store)
      expect(await store.closedEvening()).toMatchObject({ id: second.id })
    }
  })

  test('an evening that is not the one in progress cannot be closed', async () => {
    const [first, second] = [opening(1000), opening(2000)]
    const store = createDevice()
    await receive(store, first, second)
    expect(await store.closeEvening(first.id, await store.unfinished(first.id))).toBe(false)
    expect(await store.queued()).toBe(0)
  })

  test('if the server holds another version of a closing, its version counts', async () => {
    const { store, queue } = await openStand()
    const { id } = (await store.evening())!
    await close(store)
    await receive(store, { ...(await queue())[1]!, type: 'evening.reopen' })
    expect(await store.evening()).toMatchObject({ id })
  })

  test('the number promised is the one proposed after the reopening, also on a device that has only received the orders', async () => {
    const { store, queue } = await openStand(500)
    await confirm(store)
    await confirm(store)
    for (const number of [100, 101]) await store.confirmOrder({ id: uuid(), number, customer: 'Anna', note: '', lines: [acqua] })
    await close(store)
    const other = createDevice()
    await receive(other, ...(await queue()))
    for (const [device, number] of [[store, 102], [other, 502]] as const) {
      const { id, nextNumber } = (await device.closedEvening())!
      expect(nextNumber).toBe(number)
      await device.reopenEvening(id)
      expect(await device.evening()).toEqual({ id, nextNumber })
    }
  })

  test('the closing of one evening can arrive after the opening of the next', async () => {
    const [first, second] = [opening(1000), opening(2000)]
    const store = createDevice('operator')
    await receive(store, second, first)
    expect(await store.evening()).toMatchObject({ id: second.id })
    await receive(store, change('close', first.id, 1))
    expect(await store.evening()).toMatchObject({ id: second.id })
  })

  test('on a new device the cancelled orders of the evenings before the last one closed are no news', async () => {
    const [first, second] = [opening(1000), opening(2000)]
    const create = mergeCases[0]!.operations[1]!
    const sale = (evening_id: string, number: number) => ({ ...create, id: uuid(), data: { ...create.data, evening_id, number } })
    const sales = [sale(first.id, 1), sale(second.id, 2)]
    const cancelled = sales.map(({ id }) => ({ id: cancelId(id), type: 'order.cancel', author: 'cashier', device: uuid(), at: 3000, data: { order_id: id, restock: false } }))
    const store = createDevice('operator')
    await receive(store, first, change('close', first.id, 1), second, change('close', second.id, 1), ...sales, ...cancelled)
    expect((await store.orders()).map(({ number, cancellation }) => [number, cancellation!.seen])).toEqual([[1, true], [2, false]])
  })

  describe('when the server has gone back in time', () => {
    const list = [category(1, 'Bibite'), product(1, 'Acqua')]
    /** Everything the server has been sent, in the order it got there. */
    const arrived = (server: ReturnType<typeof createServer>) => server.sent.flat().map(({ type }) => type)
    /** Never closed when an order gets there, unless it is for good. */
    async function lose(prepare: (store: LocalStore) => Promise<unknown>, offline: (store: LocalStore) => Promise<unknown>, kept = 0) {
      const { store, queue } = await openStand()
      await prepare(store)
      const known = await queue()
      const first = openApp(createServer(news(9, [...list, ...known.map(entry)])), store)
      await first.idleFor(3000)
      first.sync.stop()
      await offline(store)
      const before = [(await store.evening())?.id, (await store.closedEvening())?.id]
      // Nothing is looked at together with a cursor the server does not have.
      const refusing = createServer({ status: 409 }, 'offline')
      const interrupted = openApp(refusing, store)
      await interrupted.idleFor(3000)
      interrupted.sync.stop()
      const server = createServer(({ operations: sent = [] }) => news(9, [...list, ...known.slice(0, kept).map(entry), ...sent.map(entry)]))
      await openApp(server, store).idleFor(3000)
      expect(await store.queued()).toBe(0)
      expect([(await store.evening())?.id, (await store.closedEvening())?.id]).toEqual(before)
      return arrived(server)
    }

    test('orders are sent again before the closing', async () => {
      expect(await lose(async (store) => (await confirm(store), await close(store)), async () => {})).toEqual(['evening.open', 'order.create', 'evening.close'])
    })

    test('also if the closing was still waiting to be sent for the first time', async () => {
      expect(await lose(confirm, close)).toEqual(['evening.open', 'order.create', 'evening.close'])
    })

    test('a reopening is sent again before the orders, so the closing the server still has does not make them late', async () => {
      const reopenAndSell = async (store: LocalStore) => {
        await close(store)
        await store.reopenEvening((await store.closedEvening())!.id)
        await confirm(store)
        await close(store)
      }
      expect(await lose(reopenAndSell, async () => {}, 2)).toEqual(['evening.reopen', 'order.create', 'evening.close'])
    })
  })

  describe('when the server still has the closing but not the reopening, and an order is waiting', () => {
    const list = [category(1, 'Bibite'), product(1, 'Acqua')]
    /** What the server is sent before it has said everything it has. */
    async function lostReopening() {
      const { store, queue } = await openStand()
      await close(store)
      await store.reopenEvening((await store.closedEvening())!.id)
      const known = await queue()
      const first = openApp(createServer(news(9, [...list, ...known.map(entry)])), store)
      await first.idleFor(3000)
      first.sync.stop()
      await confirm(store)
      return { store, kept: known.slice(0, 2).map(entry) }
    }
    const types = (sent: Operation[][]) => sent.map((operations) => operations.map(({ type }) => type))

    test('the reopening gets there first, even before anything has been received again', async () => {
      const { store, kept } = await lostReopening()
      // As the real one: what it is sent is in the last page too.
      const log: unknown[] = [...kept]
      const server = createServer({ status: 409 }, ({ operations: sent = [] }) => (log.push(...sent.map(entry)), news(2, list, true)), () => news(9, log))
      await openApp(server, store).idleFor(3000)
      expect(types(server.sent)).toEqual([['order.create'], ['evening.reopen', 'order.create']])
      expect(await store.queued()).toBe(0)
      expect(await store.evening()).toMatchObject({ nextNumber: 2 })
    })

    test('also if the rebuild is interrupted and the app is restarted', async () => {
      const { store, kept } = await lostReopening()
      const interrupted = openApp(createServer({ status: 409 }, 'offline'), store)
      await interrupted.idleFor(3000)
      interrupted.sync.stop()
      const server = createServer(({ operations: sent = [] }) => news(9, [...list, ...kept, ...sent.map(entry)]))
      await openApp(server, store).idleFor(3000)
      expect(types(server.sent)).toEqual([['evening.reopen', 'order.create']])
      expect(await store.queued()).toBe(0)
    })

    test('and the order leaves at once even if the price list never comes back', async () => {
      const { store, kept } = await lostReopening()
      const server = createServer({ status: 409 }, news(2, kept))
      const { sync, idleFor } = openApp(server, store)
      await idleFor(3000)
      expect(sync.status.value).toBe('failing')
      expect(types(server.sent)[1]).toEqual(['evening.reopen', 'order.create'])
    })
  })

  test('a closing this app did not understand before the update is received again', async () => {
    const options = { indexedDB: new IDBFactory(), IDBKeyRange }
    const old = new Dexie('comanda', options)
    old.version(7).stores({ categories: 'id', products: 'id', queue: '++, id', meta: '', evenings: 'id', orders: 'id, evening, unconfirmed', refused: 'id', movements: 'id, productId, operation.at', productStates: 'id' })
    const open = opening(1000)
    await old.table('evenings').add({ id: open.id, open })
    await old.table('meta').put({ cursor: 4, syncedAt: 5 }, 'sync')
    old.close()

    const store = createDevice('cashier', openDatabase(options))
    expect(await store.evening()).toMatchObject({ id: open.id })
    const all = [category(1, 'Bibite'), product(1, 'Acqua'), entry(open), entry(change('close', open.id, 1))]
    await openApp(createServer(({ cursor }) => (cursor > 4 ? { status: 409 } : news(4)), news(4, all)), store).idleFor(3000)
    expect(await store.evening()).toBeNull()
    expect(await store.closedEvening()).toMatchObject({ id: open.id })
  })
})

describe('confirming an order', () => {
  test('saves what was on the screen, the next number and the operation to send', async () => {
    const { store, queue } = await openStand(41)
    const id = await confirm(store, '  Zoë   🍺 ', [acqua, birra])

    expect(await store.orders()).toMatchObject([
      { id, number: 41, customer: 'Zoë 🍺', lines: [acqua, birra], receivedAt: null },
    ])
    expect((await store.evening())!.nextNumber).toBe(42)
    expect((await queue())[1]).toMatchObject({
      id,
      type: 'order.create',
      author: 'cashier',
      data: {
        number: 41,
        customer: 'Zoë 🍺',
        lines: [
          { product_id: 1, name: 'Acqua', price_cents: 100, quantity: 2 },
          { product_id: 2, name: 'Birra', price_cents: 450, quantity: 1 },
        ],
      },
    })
  })

  test('a double tap creates one order', async () => {
    const { store } = await openStand()
    const order = { id: uuid(), number: 1, customer: 'Mario', note: '', lines: [acqua] }
    await Promise.all([store.confirmOrder(order), store.confirmOrder(order)])
    await store.confirmOrder(order)

    expect(await store.orders()).toHaveLength(1)
    expect(await store.queued()).toBe(2)
    expect((await store.evening())!.nextNumber).toBe(2)
  })

  test('if one part cannot be saved, nothing is', async () => {
    const { db, store } = await openStand()
    db.queue.hook('creating', () => {
      throw new Error('QuotaExceeded')
    })
    await expect(confirm(store)).rejects.toThrow()

    expect(await store.orders()).toEqual([])
    expect(await store.queued()).toBe(1)
    expect((await store.evening())!.nextNumber).toBe(1)
  })

  test.each<[string, string, Line[]]>([
    ['without a customer', '   ', [acqua]],
    ['without products', 'Mario', []],
    ['with an amount that is not in whole cents', 'Mario', [{ ...acqua, priceCents: 0.5 }]],
  ])('%s is not possible', async (_case, customer, lines) => {
    const { store } = await openStand()
    await expect(confirm(store, customer, lines)).rejects.toThrow()
    expect(await store.orders()).toEqual([])
    expect(await store.queued()).toBe(1)
  })

  test('without an evening is not possible', async () => {
    const store = createDevice()
    await expect(store.confirmOrder({ id: uuid(), number: 1, customer: 'Mario', note: '', lines: [acqua] })).rejects.toThrow()
    expect(await store.queued()).toBe(0)
  })

  test('a name the server would refuse is made acceptable', async () => {
    const { store } = await openStand()
    await confirm(store, `Ann\uD83Da\u0000\n${'è'.repeat(60)}`)
    const [order] = await store.orders()
    expect(order!.customer).toBe(`Anna ${'è'.repeat(35)}`)
  })

  test('the note is saved and sent with the order, made acceptable to the server', async () => {
    const { store, queue } = await openStand()
    await confirm(store, 'Mario', [acqua], uuid(), ` Senza\n cipolla \uD83D${'🥜'.repeat(200)}`)
    const note = `Senza cipolla ${'🥜'.repeat(126)}`
    expect((await store.orders())[0]!.note).toBe(note)
    expect((await queue())[1]!.data).toMatchObject({ note })
  })

  test('an order without a note is exactly as those made before notes existed', async () => {
    const { store, queue } = await openStand()
    await confirm(store, 'Mario', [acqua], uuid(), '  \n ')
    expect(Object.keys((await queue())[1]!.data)).toEqual(['evening_id', 'number', 'customer', 'lines'])
    expect((await store.orders())[0]!.note).toBeNull()
  })

  test('the number goes on even if the clock goes back', async () => {
    let now = 2_000_000
    const store = createDevice('cashier', createDatabase(), () => now)
    await store.openEvening(10)
    await confirm(store)
    now = 1_000_000
    await confirm(store)
    expect((await store.evening())!.nextNumber).toBe(12)
  })

  test('a device that has received the evening goes on from the highest number', async () => {
    const { store, queue } = await openStand(41)
    await confirm(store)
    await confirm(store)
    const other = createDevice()
    await openApp(createServer(news(9, (await queue()).map(entry))), other).idleFor(3000)

    expect((await other.evening())!.nextNumber).toBe(43)
  })
})

describe('the number of the slip', () => {
  const next = async (store: LocalStore) => (await store.evening())!.nextNumber
  const give = (store: LocalStore, number: number, accepted: string[] = [], id = uuid()) =>
    store.confirmOrder({ id, number, customer: `Cliente ${number}`, note: '', lines: [acqua] }, accepted)
  /** What the operator's device says about an order, received from the server. */
  const said = (orderId: string, status: OrderStatus, sequence = 1) =>
    entry({ id: uuid(), type: 'order.status', author: 'operator', device: uuid(), at: 1, data: { order_id: orderId, status, sequence } })
  async function receive(store: LocalStore, ...entries: unknown[]) {
    const { cursor } = await store.syncState()
    const app = openApp(createServer(news(cursor + entries.length, entries)), store)
    await app.idleFor(3000)
    app.sync.stop()
  }

  test('goes on from the last one used, not from the highest: also in another tab and after receiving everything again', async () => {
    const { db, store, queue } = await openStand(57)
    await confirm(store)
    await give(store, 1)
    expect(await next(store)).toBe(2)
    expect(await next(createDevice('cashier', db))).toBe(2)

    const all = (await queue()).map(entry)
    const app = openApp(createServer({ status: 409 }, news(9, [...drinks.data.entries, ...all])), store)
    await app.idleFor(3000)
    app.sync.stop()
    expect(await next(store)).toBe(2)
    expect((await queue()).map(({ id }) => id)).toEqual([])
  })

  test('starts again from 1 after the highest the server accepts', async () => {
    const { store } = await openStand()
    await give(store, 999_999)
    expect(await next(store)).toBe(1)
  })

  test('if it belongs to an open order nothing is saved, until the cashier accepts to share it with that order', async () => {
    const { store } = await openStand(57)
    const first = await confirm(store)
    const id = uuid()
    expect(await give(store, 57, [], id)).toMatchObject([{ id: first, customer: 'Mario', status: 'new' }])
    expect(await store.orders()).toHaveLength(1)
    expect(await store.queued()).toBe(2)
    expect(await next(store)).toBe(58)

    expect(await give(store, 57, [first], id)).toEqual([])
    expect(await give(store, 57, [], id)).toEqual([])
    expect(await store.orders()).toHaveLength(2)

    // A third one: only what has not been answered yet.
    expect(await give(store, 57, [first])).toMatchObject([{ id }])
  })

  test('is free again once its order is delivered, and taken if the operator goes back', async () => {
    const { store } = await openStand(57)
    const first = await confirm(store)
    await receive(store, said(first, 'delivered'))
    expect(await give(store, 57)).toEqual([])

    const { store: other } = await openStand(57)
    const undone = await confirm(other)
    await receive(other, said(undone, 'delivered'), said(undone, 'ready', 2))
    expect(await give(other, 57)).toMatchObject([{ id: undone, status: 'ready' }])
  })

  test('is taken also by an open order of an earlier evening', async () => {
    const { store } = await openStand(57)
    const first = await confirm(store)
    const evening = { id: uuid(), type: 'evening.open', author: 'cashier', device: uuid(), at: Date.UTC(2030, 0), data: { first_number: 57 } }
    await receive(store, entry(evening))
    expect(await store.evening()).toEqual({ id: evening.id, nextNumber: 57 })
    expect(await confirmProposed(store)).toMatchObject([{ id: first }])
  })
  const confirmProposed = async (store: LocalStore) => give(store, await next(store))

  test('belongs to the orders still open, or else to the last one that is over', () => {
    const order = (id: string, number: number, status: OrderStatus): Order => ({
      id, eveningId: 'any', number, customer: id, note: null, lines: [], confirmedAt: 0, receivedAt: null, status, statusAt: null, cancellation: null, arrival: null,
    })
    const orders = [order('a', 1, 'delivered'), order('b', 1, 'delivered'), order('c', 2, 'ready'), order('d', 2, 'delivered'), order('e', 2, 'new')]
    const owners = (number: number) => ownersOf(orders, number).map(({ id }) => id)
    expect([owners(1), owners(2), owners(3)]).toEqual([['b'], ['c', 'e'], []])
  })

  test('is typed one digit at a time, as printed', () => {
    const type = (digits: string) => [...digits].reduce((typed, digit) => typeDigit(typed, digit) ?? typed, '')
    expect(readSlip(type('41'))).toEqual({ number: 41 })
    // Many blocks are printed with zeros in front.
    expect(type('0041')).toBe('41')
    expect(readSlip(type('999999'))).toEqual({ number: 999_999 })
    expect(typeDigit('999999', '9')).toBeNull()
    expect(typeDigit('100000', '0')).toBeNull()
  })

  test.each([['', 'Scrivi il numero'], ['0', 'parte da 1'], ['1000000', '999999']])('«%s» is explained', (typed, problem) => {
    expect(readSlip(typed)).toEqual({ problem: expect.stringContaining(problem) })
  })
})

describe('cart', () => {
  const sold = { id: 1, categoryId: 1, name: 'Acqua', priceCents: 100, position: 1, active: true, stock: null, status: 'available' as const, expected: null }
  const beer = { ...sold, id: 2, name: 'Birra', priceCents: 450 }
  const priceList = (...products: (typeof sold)[]) => [{ id: 1, name: 'Bibite', position: 1, active: true, products }]
  const lines = addProduct(addProduct(addProduct([], sold), beer), sold)

  test('adds up products and total', () => {
    expect(lines.map(({ quantity }) => quantity)).toEqual([2, 1])
    expect(totalCents(lines)).toBe(650)
    expect(countOf(lines, 1)).toBe(2)
    expect(totalCents(removeOne(lines, 1))).toBe(550)
    expect(totalCents(addOne(lines, 2))).toBe(1100)
  })

  test('a line taken down to zero keeps its place, so the next one does not move under the finger', () => {
    const none = removeOne(removeOne(removeOne(lines, 1), 1), 1)
    expect(none.map(({ quantity }) => quantity)).toEqual([0, 1])
    expect(inCart(none).map(({ name }) => name)).toEqual(['Birra'])
    expect(addOne(none, 1).map(({ quantity }) => quantity)).toEqual([1, 1])
    // The finger is on the products: now it can go away.
    expect(addProduct(none, beer).map(({ name }) => name)).toEqual(['Birra'])
  })

  test('a quantity stops at the highest the server accepts', () => {
    const many = [{ ...acqua, quantity: 999 }]
    expect(countOf(addProduct(many, sold), 1)).toBe(999)
    expect(countOf(addOne(many, 1), 1)).toBe(999)
  })

  test('follows the price list, and tells what has changed', () => {
    const followed = followPriceList(lines, priceList({ ...sold, name: 'Acqua gassata' }, { ...beer, priceCents: 500 }))
    expect(followed.lines).toEqual([
      { ...acqua, name: 'Acqua gassata' },
      { ...birra, priceCents: 500 },
    ])
    expect(followed.changes).toEqual([
      { kind: 'name', from: 'Acqua', to: 'Acqua gassata' },
      { kind: 'price', name: 'Birra', from: 450, to: 500 },
    ])
  })

  test('a product no longer on sale leaves the cart', () => {
    expect(followPriceList(lines, priceList(sold))).toEqual({ lines: [acqua], changes: [{ kind: 'gone', name: 'Birra' }] })
  })

  test('says nothing when nothing it holds has changed', () => {
    expect(followPriceList(lines, priceList(sold, beer, { ...beer, id: 3 })).changes).toEqual([])
    const none = removeOne(lines, 2)
    expect(followPriceList(none, priceList(sold, { ...beer, priceCents: 1 })).changes).toEqual([])
    expect(followPriceList(none, priceList(sold)).changes).toEqual([])
  })
})

describe('change', () => {
  test.each([
    ['exact', 1150, 1150, { change: 0 }],
    ['too much', 1150, 2000, { change: 850 }],
    ['not enough', 1150, 1000, { missing: 150 }],
  ])('%s', (_case, total, received, expected) => {
    expect(changeFor(total, received)).toEqual(expected)
  })
})

describe('orders with the same name', () => {
  const order = (number: number, customer: string, status: OrderStatus = 'new'): Order => ({
    id: String(number), eveningId: 'any', number, customer, note: null, lines: [], confirmedAt: 0, receivedAt: null, status, statusAt: null, cancellation: null, arrival: null,
  })
  const numbers = (customer: string, ...orders: Order[]) => sameNameOrders(orders, customer).map(({ number }) => number)

  test('are found however the name is written', () => {
    expect(numbers(' zoe  ROSSI', order(1, 'Zoë Rossi'), order(2, 'Zoe'), order(3, 'Zoé rossi'))).toEqual([1, 3])
  })

  test('are only those still open', () => {
    const orders = [order(1, 'Mario', 'delivered'), order(2, 'Mario', 'ready'), order(3, 'Mario', 'preparing')]
    expect(numbers('Mario', ...orders)).toEqual([2, 3])
  })

  test('are none without a name', () => {
    expect(numbers('  ', order(1, 'Mario'))).toEqual([])
  })
})

describe('merging', () => {
  test.each(mergeCases)('$name: the result is the same in every order of arrival', async ({ operations, expected }) => {
    for (const arrival of permutations<object>(operations)) {
      const db = createDatabase()
      const store = createDevice('cashier', db)
      const server = createServer(...arrival.map((operation, index) => news(index + 1, [entry(operation)], index + 1 < arrival.length)))
      await openApp(server, store).idleFor(3000)

      const orders = (await store.orders()).map((order) => ({
        id: order.id,
        evening_id: order.eveningId,
        number: order.number,
        customer: order.customer,
        note: order.note,
        confirmed_at: order.confirmedAt,
        lines: order.lines.map((line) => ({ product_id: line.productId, name: line.name, price_cents: line.priceCents, quantity: line.quantity })),
        received_at: order.receivedAt,
        status: order.status,
        status_at: order.statusAt,
        cancellation: order.cancellation && {
          at: order.cancellation.at,
          restock: order.cancellation.restock,
          reason: order.cancellation.reason,
          money: order.cancellation.money,
        },
      }))
      const records = await db.evenings.toArray()
      const evenings = records.map((record) => ({
        id: record.id,
        first_number: record.open?.data.first_number ?? null,
        opened_at: record.open?.at ?? null,
        closed: lastChange(record)?.type === 'evening.close',
      }))
      expect({ evenings, current_evening: currentEvening(records)?.id ?? null, orders }).toEqual(expected)
    }
  })

  test.each(malformed)('an operation the server would refuse is not understood either: $name', async ({ operation }) => {
    const { sync, store } = openApp(createServer(news(1, [entry(operation)])), createDevice())
    await vi.waitFor(() => expect(sync.status.value).toBe('invalid'))
    expect((await store.syncState()).cursor).toBe(0)
  })

  test('orders come oldest first', async () => {
    const [evening, first] = mergeCases[0]!.operations
    const later = { ...first!, id: uuid(), at: first!.at + 1, data: { ...first!.data, number: 2 } }
    const store = createDevice()
    await openApp(createServer(news(3, [later, first, evening].map(entry))), store).idleFor(3000)
    expect(await summary(store)).toEqual(['41 Zoë 🍺', '2 Zoë 🍺'])
  })

  test('if the server holds another version of an order, its version counts', async () => {
    const { store, queue } = await openStand()
    await confirm(store)
    const [, mine] = await queue()
    const original = { ...mine!, data: { ...mine!.data, number: 99 } }
    await openApp(createServer(news(1, [entry(original)])), store).idleFor(3000)
    expect(await summary(store)).toEqual(['99 Mario'])
  })
})

describe('the queue', () => {
  test('is sent in order, and emptied only by the confirmation', async () => {
    const { store, queue } = await openStand()
    await confirm(store, 'Anna')
    const before = await queue()
    const server = createServer('offline', { status: 500 }, { status: 401 }, { data: '<h1>Wi-Fi</h1>' })
    const { sync, clock, idleFor } = openApp(server, store)
    for (const wait of [3000, 6000, 12_000, 15_000]) {
      await idleFor(wait)
      expect(await queue()).toEqual(before)
      clock.pass(wait)
    }
    await vi.waitFor(() => expect(sync.status.value).toBe('online'))

    expect(await queue()).toEqual([])
    expect(server.sent).toHaveLength(5)
    expect(server.sent.every((sent) => JSON.stringify(sent) === JSON.stringify(before))).toBe(true)
    expect(await summary(store)).toEqual(['1 Anna'])
  })

  test('after a lost answer the same operations are sent again', async () => {
    const { store, queue } = await openStand()
    await confirm(store)
    const server = createServer('silent')
    const { clock, idleFor } = openApp(server, store)
    await vi.waitFor(() => expect(server.open()).toBe(1))
    clock.pass(10_000)
    await idleFor(3000)
    clock.pass(3000)
    await idleFor(3000)

    expect(server.sent).toHaveLength(2)
    expect(server.sent[1]).toEqual(server.sent[0])
    expect(await queue()).toEqual([])
  })

  test('is sent in blocks, one after the other', async () => {
    const { store } = await openStand()
    for (let i = 0; i < 60; i++) await confirm(store)
    const server = createServer()
    await openApp(server, store).idleFor(3000)

    expect(server.sent.map(({ length }) => length)).toEqual([50, 11])
    expect(new Set(server.sent.flat().map(({ id }) => id)).size).toBe(61)
    expect(await store.queued()).toBe(0)
  })

  test('a refused operation is set aside with its reason, and the others go on', async () => {
    const { db, store, queue } = await openStand()
    const id = await confirm(store)
    const [opening, order] = await queue()
    const server = createServer(({ cursor }) => ({
      data: { ...news(cursor).data, accepted: [opening!.id], refused: [{ id, reason: 'malformed' }] },
    }))
    const { sync, idleFor } = openApp(server, store)
    await idleFor(3000)

    expect(sync.status.value).toBe('online')
    expect(await queue()).toEqual([])
    expect(await db.refused.toArray()).toEqual([{ id, reason: 'malformed', operation: order }])
    expect(await store.refused()).toBe(1)
    expect(await store.orders()).toHaveLength(1)
  })

  test('what the server could not save stays in the queue, and nobody reads «Online»', async () => {
    const { store, queue } = await openStand()
    const id = await confirm(store)
    const [opening] = await queue()
    const server = createServer(({ cursor }) => ({ data: { ...news(cursor).data, accepted: [opening!.id] } }))
    const { sync, clock, idleFor } = openApp(server, store)
    await idleFor(3000)
    expect(sync.status.value).toBe('failing')
    expect((await queue()).map((operation) => operation.id)).toEqual([id])

    clock.pass(3000)
    await idleFor(3000)
    expect(sync.status.value).toBe('online')
    expect(await queue()).toEqual([])
  })

  test('confirmations count even if this app does not understand the news that come with them', async () => {
    const { store } = await openStand()
    const { sync, idleFor } = openApp(createServer(news(1, [{ type: 'discount', data: {} }])), store)
    await idleFor(3000)

    expect(sync.status.value).toBe('invalid')
    expect(await store.queued()).toBe(0)
  })

  test('the operations of another role wait for their author', async () => {
    const { db, store } = await openStand()
    await confirm(store)
    const operator = createDevice('operator', db)
    const server = createServer()
    await openApp(server, operator).idleFor(3000)

    // Only the operator's own confirmation of the order found on the device.
    expect(server.sent.flat().map(({ type }) => type)).toEqual(['order.received'])
    expect(await store.queued()).toBe(2)
  })

  test('a local operation is sent at once, even while another request is in progress', async () => {
    const { store } = await openStand()
    let answer = (_reply: object) => {}
    const server = createServer(news(0), () => new Promise((resolve) => (answer = resolve)))
    const { sync, clock, idleFor } = openApp(server, store)
    await idleFor(3000)

    await confirm(store, 'Anna')
    sync.now()
    await vi.waitFor(() => expect(server.open()).toBe(1))
    await confirm(store, 'Bruno')
    sync.now()
    answer(news(0))
    await idleFor(3000)

    expect(server.sent.map((sent) => sent.map(({ type }) => type))).toEqual([['evening.open'], ['order.create'], ['order.create']])
    expect(server.mostOpen()).toBe(1)
    expect(clock.now()).toBe(Date.UTC(2026, 7, 14, 18))
  })

  test('with two tabs each operation is sent once', async () => {
    const { store } = await openStand()
    await confirm(store)
    const tabs = createTabs()
    const server = createServer()
    const first = openApp(server, store, tabs)
    const second = openApp(server, store, tabs)
    await first.idleFor(3000)
    await second.idleFor(3000)

    expect(server.sent.flat()).toHaveLength(2)
    expect(server.mostOpen()).toBe(1)
  })
})

describe('the operator', () => {
  const [evening, order] = mergeCases[0]!.operations

  test('confirms each order received, once, and tells the server at once', async () => {
    const db = createDatabase()
    const store = createDevice('operator', db)
    const server = createServer(news(1, [entry(evening)], true), news(2, [entry(order)]))
    const { clock, idleFor } = openApp(server, store)
    await idleFor(3000)

    expect(server.sent).toMatchObject([[{ type: 'order.received', author: 'operator', data: { order_id: order!.id } }]])
    expect((await store.orders())[0]!.receivedAt).not.toBeNull()
    clock.pass(3000)
    await idleFor(3000)
    expect(server.sent).toHaveLength(1)
  })

  test('does not confirm again what the log already says it has received', async () => {
    const store = createDevice('operator')
    const [, , received] = mergeCases[0]!.operations
    const server = createServer(news(2, [entry(evening), entry(order)], true), news(3, [entry(received)]))
    await openApp(server, store).idleFor(3000)
    expect(server.sent).toEqual([])
  })

  test('the cashier confirms nothing', async () => {
    const server = createServer(news(2, [entry(evening), entry(order)]))
    await openApp(server, createDevice()).idleFor(3000)
    expect(server.sent).toEqual([])
  })
})

describe('when the server has gone back in time', () => {
  const conflict = { status: 409 }

  /** A cashier whose two orders were confirmed by the server. */
  async function synced() {
    const { db, store, queue } = await openStand()
    await confirm(store, 'Anna')
    await confirm(store, 'Bruno')
    const operations = await queue()
    const server = createServer(news(9, [category(1, 'Bibite'), product(1, 'Acqua'), ...operations.map(entry)]))
    await openApp(server, store).idleFor(3000)
    expect(await store.queued()).toBe(0)
    return { db, store, queue, operations }
  }

  test('what it has lost is sent again, and nothing disappears from the device', async () => {
    const { store, queue, operations } = await synced()
    await confirm(store, 'Carla')
    const waiting = await queue()
    const kept = [category(1, 'Bibite'), product(3, 'Cola'), entry(operations[0])]
    const server = createServer(conflict, ({ operations: sent = [] }) => news(2, [...kept, ...sent.map(entry)]))
    const { sync, idleFor } = openApp(server, store)
    await idleFor(3000)

    expect(sync.status.value).toBe('online')
    expect(server.sent).toEqual([waiting, waiting, operations.slice(1)])
    expect(await queue()).toEqual([])
    expect(await summary(store)).toEqual(['1 Anna', '2 Bruno', '3 Carla'])
    expect((await store.priceList())[0]!.products.map(({ name }) => name)).toEqual(['Cola'])
  })

  test('orders are sent again even if it has lost the price list', async () => {
    const { store, queue, operations } = await synced()
    const server = createServer(conflict, news(0), ({ operations: sent = [] }) => news(3, sent.map(entry)))
    const { sync, clock, idleFor } = openApp(server, store)
    await idleFor(3000)
    expect(sync.status.value).toBe('failing')
    clock.pass(3000)
    await vi.waitFor(async () => expect(await queue()).toEqual([]))

    expect(server.sent.at(-1)!.map(({ id }) => id)).toEqual(operations.map(({ id }) => id))
    expect(await store.priceList()).toHaveLength(1)
  })
})

test('after an update the orders already on the device are still there, and new', async () => {
  const options = { indexedDB: new IDBFactory(), IDBKeyRange }
  const old = new Dexie('comanda', options)
  old.version(1).stores({ categories: 'id', products: 'id', queue: '++', meta: '' })
  old.version(2).stores({ evenings: 'id', orders: 'id, evening, unconfirmed', queue: '++, id', refused: 'id' })
  const create = mergeCases[0]!.operations[1] as Operation
  await old.table('orders').add({ id: create.id, create })
  await old.table('queue').add(create)
  old.close()

  const store = createDevice('cashier', openDatabase(options))
  expect((await store.orders()).map(({ id, status }) => [id, status])).toEqual([[create.id, 'new']])
  expect(await store.pending(10)).toEqual([create])
})

test('a database made by the first version keeps its data and its queue', async () => {
  const options = { indexedDB: new IDBFactory(), IDBKeyRange }
  const old = new Dexie('comanda', options)
  old.version(1).stores({ categories: 'id', products: 'id', queue: '++', meta: '' })
  const waiting = mergeCases[0]!.operations[0] as Operation
  await old.table('queue').add(waiting)
  await old.table('categories').add({ id: 1, name: 'Bibite', position: 1, active: true })
  await old.table('meta').put({ cursor: 3, syncedAt: 5 }, 'sync')
  old.close()

  const store = createDevice('cashier', openDatabase(options))
  expect((await store.syncState()).syncedAt).toBe(5)
  expect(await store.pending(10)).toEqual([waiting])
  const server = createServer({ status: 409 }, drinks)
  await openApp(server, store).idleFor(3000)
  // The server does not look at what comes with a cursor it does not have.
  expect(server.sent).toEqual([[waiting], [waiting]])
  expect(await store.queued()).toBe(0)
})

test('a note this app did not understand before the update is received again', async () => {
  const options = { indexedDB: new IDBFactory(), IDBKeyRange }
  const old = new Dexie('comanda', options)
  old.version(1).stores({ categories: 'id', products: 'id', queue: '++', meta: '' })
  old.version(2).stores({ evenings: 'id', orders: 'id, evening, unconfirmed', queue: '++, id', refused: 'id' })
  old.version(3)
  const [opening, create, received] = mergeCases[0]!.operations as Operation[]
  // The operator's device dropped the note, and its cursor is already past the order.
  await old.table('orders').add({ id: create!.id, create, received, seen: true })
  await old.table('products').add({ id: 1, categoryId: 1, name: 'Acqua', priceCents: 100, position: 1, active: true })
  await old.table('categories').add({ id: 1, name: 'Bibite', position: 1, active: true })
  await old.table('meta').put({ cursor: 5, syncedAt: 5 }, 'sync')
  old.close()

  const store = createDevice('operator', openDatabase(options))
  expect(await store.priceList()).toHaveLength(1)
  const withNote = { ...create!, data: { ...create!.data, note: 'Allergia alle noci' } }
  const all = [category(1, 'Bibite'), product(1, 'Acqua'), entry(opening), entry(withNote), entry(received)]
  // As the server does with a cursor it does not have.
  const server = createServer(({ cursor }) => (cursor > 5 ? { status: 409 } : news(5)), news(5, all))
  await openApp(server, store).idleFor(3000)

  expect(server.cursors).toEqual([Number.MAX_SAFE_INTEGER, 0])
  expect(await store.orders()).toMatchObject([{ note: 'Allergia alle noci' }])
  expect(server.sent).toEqual([])
})
