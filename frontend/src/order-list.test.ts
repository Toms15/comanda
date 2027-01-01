import { Dexie } from 'dexie'
import { describe, expect, test, vi } from 'vitest'
import type { Delivery } from './delivery'
import type { LocalStore } from './local-store'
import { byUrgency, findOrders, ofEvening } from './order-search'
import type { OrderStatus } from './operations'
import { followContact, type Contact } from './contact'
import { category, createDatabase, createDevice, createServer, drinks, listed, news, openApp, product, type Reply } from './sync-fakes'
import { readSyncPage } from './sync-page'
import { freshnessText, operatorText } from './sync-text'

const uuid = () => crypto.randomUUID() as string
const DEVICE = uuid()
const order = (number: number, customer: string, more: { status?: OrderStatus; at?: number; eveningId?: string } = {}) => {
  const { status = 'new', at = number, eveningId = 'tonight' } = more
  return { id: `${number}-${customer}`, eveningId, number, customer, note: null, lines: [], confirmedAt: at, receivedAt: null, status, statusAt: status === 'new' ? null : at, cancellation: null, arrival: null }
}

describe('looking for an order', () => {
  const names = (typed: string, ...orders: ReturnType<typeof order>[]) => findOrders(orders, typed).map(({ number, customer }) => `${number} ${customer}`)

  test('by number the exact one comes first, then those that begin with it', () => {
    const orders = [order(112, 'Anna'), order(212, 'Bea'), order(120, 'Carlo'), order(12, 'Dino'), order(3, 'Tavolo 12'), order(4, 'Eva')]
    expect(names('12', ...orders)).toEqual(['12 Dino', '120 Carlo', '112 Anna', '212 Bea', '3 Tavolo 12'])
    for (const typed of [' 12 ', 'n. 12', 'N.12', 'n° 12', '#12', '0012']) expect(names(typed, ...orders)[0], typed).toBe('12 Dino')
  })

  test('two orders with the same number are both found, in the order they had', () => {
    expect(names('8', order(8, 'Mario'), order(80, 'Eva'), order(8, 'Zoë'))).toEqual(['8 Mario', '8 Zoë', '80 Eva'])
  })

  test('by name, part of it is enough, and accents, capitals and apostrophes make no difference', () => {
    const orders = [order(1, 'Giovanna'), order(2, 'Rossi Anna'), order(3, 'Niccolò'), order(4, 'D’Angelo')]
    expect(names('ANNA', ...orders)).toEqual(['2 Rossi Anna', '1 Giovanna'])
    expect(names('nicco', ...orders)).toEqual(['3 Niccolò'])
    expect(names('niccolò', order(3, 'Niccolo'))).toEqual(['3 Niccolo'])
    expect(names("d'angelo", ...orders)).toEqual(['4 D’Angelo'])
    expect(names('anna  ross', ...orders)).toEqual(['2 Rossi Anna'])
    expect(names('anna 1', ...orders)).toEqual(['1 Giovanna'])
    expect(names('zz', ...orders)).toEqual([])
  })

  test('the orders of the evening are listed, with those of the others that are still open', () => {
    const orders = [order(1, 'Ieri', { eveningId: 'before' }), order(2, 'Finito', { eveningId: 'before', status: 'delivered' }), order(3, 'Oggi')]
    expect(ofEvening(orders, 'tonight').map(({ customer }) => customer)).toEqual(['Ieri', 'Oggi'])
    expect(ofEvening(orders, undefined).map(({ customer }) => customer)).toEqual(['Ieri', 'Oggi'])
  })

  test('open orders are listed from the oldest, delivered ones from the last', () => {
    const { open, delivered } = byUrgency([
      order(2, 'b'), order(1, 'a'), order(3, 'c', { status: 'delivered', at: 5 }), order(4, 'd', { status: 'delivered', at: 9 }), order(5, 'e', { status: 'ready' }),
    ])
    expect(open.map(({ number }) => number)).toEqual([1, 2, 5])
    expect(delivered.map(({ number }) => number)).toEqual([4, 3])
  })
})

describe('how far an order has got', () => {
  const entry = (data: unknown) => ({ type: 'operation', data })
  const said = (type: string, data: object) => entry({ id: uuid(), type, author: 'operator', device: DEVICE, at: 1, data })

  async function openStand() {
    const db = createDatabase()
    const store = createDevice('cashier', db)
    await store.openEvening(1)
    const id = uuid()
    await store.confirmOrder({ id, number: 1, customer: 'Mario', note: '', lines: [{ productId: 1, name: 'Acqua', priceCents: 100, quantity: 1 }] })
    return { db, store, id }
  }
  /** What is said of the order, in the list and on its own. */
  const progress = async (store: LocalStore, id: string): Promise<Delivery> => {
    const listed = (await store.trackedOrders()).find((order) => order.id === id)!.delivery
    expect(await store.delivery(id)).toBe(listed)
    return listed
  }

  test('in the queue until the server answers, then on the server, then received', async () => {
    const { store, id } = await openStand()
    const { clock, idleFor } = openApp(createServer('offline', drinks, news(4, [said('order.received', { order_id: id })])), store)
    await idleFor(3000)
    expect(await progress(store, id)).toBe('queued')
    clock.pass(3000)
    await idleFor(3000)
    expect(await progress(store, id)).toBe('server')
    clock.pass(3000)
    await idleFor(3000)
    expect(await progress(store, id)).toBe('received')
  })

  test('a state given by the operator says that they have it, even before they say so', async () => {
    const { store, id } = await openStand()
    await openApp(createServer(news(1, [said('order.status', { order_id: id, status: 'preparing', sequence: 1 })])), store).idleFor(3000)
    expect(await progress(store, id)).toBe('received')
  })

  test('an operation the server has neither accepted nor refused is still in the queue', async () => {
    const { store, id } = await openStand()
    await openApp(createServer({ data: { ...news(0).data, accepted: [] } }), store).idleFor(3000)
    expect(await progress(store, id)).toBe('queued')
  })

  test('a refused order is never said to be on the server', async () => {
    const { store, id } = await openStand()
    await openApp(createServer({ data: { ...news(0).data, accepted: [], refused: [{ id, reason: 'malformed' }] } }), store).idleFor(3000)
    expect(await progress(store, id)).toBe('refused')
  })

  test('once the server says its log is another one, nothing is on it until everything has been received again', async () => {
    const { store, id } = await openStand()
    const { clock, idleFor } = openApp(createServer(drinks, { status: 409 }, 'offline'), store)
    await idleFor(3000)
    expect(await progress(store, id)).toBe('server')
    clock.pass(3000)
    await vi.waitFor(async () => expect(await progress(store, id)).toBe('queued'))
    await idleFor(3000)
    // The app is closed and opened again, and the network is still away.
    expect(await progress(store, id)).toBe('queued')
    const create = (await store.orders())[0]!
    expect(create.id).toBe(id)

    // The backup did not have the order: it is sent again.
    const server = createServer(news(2, [category(1, 'Bibite'), product(1, 'Acqua')]), 'offline')
    const again = openApp(server, store)
    await again.idleFor(3000)
    expect(await store.queued()).toBe(2)
    expect(await progress(store, id)).toBe('queued')
    again.clock.pass(3000)
    await again.idleFor(3000)
    expect(await store.queued()).toBe(0)
    expect(await progress(store, id)).toBe('server')
  })

  describe('when the server goes back in time, and the network goes away while everything is received again', () => {
    /** A server with a real log, which it sends two entries at a time and to which it adds what it accepts. */
    const serverWith = (log: { type: string; data: unknown }[], pages = Infinity) => {
      const reply: Reply = ({ cursor, operations = [] }) => {
        if (cursor > log.length) return { status: 409 }
        if (pages-- <= 0) return 'offline'
        for (const data of operations) if (!log.some((known) => (known.data as { id: unknown }).id === data.id)) log.push(entry(data))
        const next = Math.min(cursor + 2, log.length)
        return news(next, log.slice(cursor, next), next < log.length)
      }
      return createServer(...Array<Reply>(40).fill(reply))
    }
    const times = (log: { data: unknown }[], id: string) => log.filter(({ data }) => (data as { id: unknown }).id === id).length

    test.each([0, 1, 2, 3])('after %i pages, no order is lost even if the log grows beyond the old cursor meanwhile', async (pages) => {
      const { store, id } = await openStand()
      const before = [category(1, 'Bibite'), product(1, 'Acqua'), product(2, 'Birra'), product(3, 'Tè'), product(4, 'Cola')]
      const first = openApp(serverWith(before), store)
      await first.idleFor(3000)
      expect(await progress(store, id)).toBe('server')
      const { cursor } = await store.syncState()
      first.sync.stop()

      // The backup has neither the evening nor the order.
      const log = before.slice(0, 5).map((item) => ({ ...item }))
      expect(cursor).toBeGreaterThan(log.length)
      log.push(category(2, 'Panini'))
      const interrupted = openApp(serverWith(log, pages), store)
      await interrupted.idleFor(3000)
      if (pages < 3) expect(await progress(store, id)).toBe('queued')
      expect(await listed(store)).toHaveLength(1)
      interrupted.sync.stop()

      // In the meantime others have written: the old cursor means something again, but something else.
      for (let price = 1; price <= 6; price++) log.push(product(1, 'Acqua', price))
      const server = serverWith(log)
      const again = openApp(server, store)
      await again.idleFor(3000)
      expect(again.sync.status.value).toBe('online')
      if (pages < 3) expect(server.cursors[0]).toBe(0)
      expect(times(log, id)).toBe(1)
      expect(await progress(store, id)).toBe('server')
      expect(await store.queued()).toBe(0)
      expect(await store.orders()).toHaveLength(1)
      expect(await listed(store)).toEqual([['Bibite', 'Acqua 6', 'Birra 100', 'Tè 100', 'Cola 100']])

      // Done once and for all.
      const requests = server.cursors.length
      again.clock.pass(3000)
      await again.idleFor(3000)
      expect(server.cursors.slice(requests)).toEqual([log.length])
    })

    test('a server without a price list is asked for everything until it has one, a little at a time', async () => {
      const { store, id } = await openStand()
      const first = openApp(serverWith([category(1, 'Bibite'), product(1, 'Acqua'), product(2, 'Birra')]), store)
      await first.idleFor(3000)
      first.sync.stop()

      const log: { type: string; data: unknown }[] = []
      const { sync, clock, idleFor } = openApp(serverWith(log), store)
      for (const wait of [3000, 6000]) {
        await idleFor(wait)
        expect(sync.status.value).toBe('failing')
        expect(await progress(store, id)).toBe('queued')
        expect(await listed(store)).toHaveLength(1)
        clock.pass(wait)
      }
      await idleFor(12_000)
      expect(times(log, id)).toBe(1)
      // The log is now longer than the old cursor.
      log.push(category(1, 'Bibite'), product(1, 'Acqua', 200))
      clock.pass(12_000)
      await idleFor(3000)
      expect(sync.status.value).toBe('online')
      expect(await listed(store)).toEqual([['Bibite', 'Acqua 200']])
      expect(await progress(store, id)).toBe('server')
      expect(times(log, id)).toBe(1)
    })

    test('a page asked for before the doubt is discarded', async () => {
      const { store } = await openStand()
      await store.applyPage(0, readSyncPage(drinks.data, 0)!, 1)
      await store.doubtServer()
      await store.applyPage(3, readSyncPage(news(5, [product(1, 'Acqua', 999)]).data, 3)!, 2)
      expect((await store.syncState()).cursor).toBe(3)
      expect(await listed(store)).toEqual([['Bibite', 'Acqua 100', 'Birra 450']])
    })
  })

  test('where the order is, the queue and the doubt are read together', async () => {
    const { db, store, id } = await openStand()
    await openApp(createServer(drinks), store).idleFor(3000)
    const lost = readSyncPage(news(9, [category(1, 'Bibite')]).data, 0)!
    /** What the server has lost goes back to the queue just after the queue has been read. */
    let change: Promise<unknown> | undefined
    db.close()
    db.use({
      stack: 'dbcore',
      name: 'in between',
      create: (core) => ({
        ...core,
        table: (name) => {
          const table = core.table(name)
          return {
            ...table,
            query: async (request) => {
              const result = await table.query(request)
              if (name !== 'queue' || change) return result
              change = Dexie.ignoreTransaction(() => store.rebuild(3, lost, 1))
              // The change is asked for while this reading is still going on.
              for (let i = 0; i < 20; i++) await table.query(request)
              return result
            },
          }
        },
      }),
    })
    await db.open()
    for (const read of [async () => (await store.trackedOrders())[0]!.delivery, () => store.delivery(id)]) {
      // Again as before the change.
      await db.queue.clear()
      await db.meta.put({ cursor: 3, syncedAt: 1 }, 'sync')
      await store.doubtServer()
      change = undefined
      expect(await read()).toBe('queued')
      await change
      expect(await store.queued()).toBe(2)
    }
  })

  test('if the right backup comes back, the doubt goes away', async () => {
    const { store, id } = await openStand()
    const { clock, idleFor } = openApp(createServer(drinks, { status: 409 }, 'offline', drinks), store)
    await idleFor(3000)
    clock.pass(3000)
    await idleFor(3000)
    expect(await progress(store, id)).toBe('queued')
    clock.pass(3000)
    await idleFor(3000)
    expect(await progress(store, id)).toBe('server')
  })

  test('what the operator has received stays so, whatever the server has lost', async () => {
    const { store, id } = await openStand()
    const { clock, idleFor } = openApp(createServer(news(1, [said('order.received', { order_id: id })]), { status: 409 }, 'offline'), store)
    await idleFor(3000)
    clock.pass(3000)
    await idleFor(3000)
    expect(await progress(store, id)).toBe('received')
  })
})

describe('the operator', () => {
  const at = Date.UTC(2026, 7, 14, 18, 41)
  /** The states after each answer: how long ago the operator was seen, every 3 seconds. */
  const follow = (...agos: (number | null | undefined)[]) => {
    let contact: Contact = { state: 'unknown' }
    return agos.map((ago, index) => (contact = followContact(contact, ago, at + index * 3000)).state)
  }

  test('is away only beyond 15 seconds', () => {
    expect(follow(0, 14_900, 15_000, 15_001)).toEqual(['here', 'here', 'here', 'away'])
    expect(follow(null, 500, undefined)).toEqual(['never', 'here', 'unknown'])
  })

  test('is back only once seen twice, so a poor connection does not turn the warning on and off', () => {
    expect(follow(18_000, 1000, 1000)).toEqual(['away', 'unsteady', 'here'])
    // The same sync, told twice.
    expect(follow(18_000, 1000, 4100, 6900)).toEqual(['away', 'unsteady', 'unsteady', 'unsteady'])
    // Every 18 seconds.
    expect(follow(17_000, 2000, 5000, 8000, 11_000, 14_000, 17_000, 2000)).not.toContain('here')
    expect(follow(17_000, 2000, 5000, 8000, 11_000, 14_000, 100)).not.toContain('here')
  })

  test('a clock set back while they were away does not keep the warning on', () => {
    const away = followContact({ state: 'here', seenAt: at, ago: 0 }, 20_000, at + 20_000)
    const back = followContact(away, 1000, at - 3_600_000)
    expect(back.state).toBe('unsteady')
    expect(followContact(back, 1000, at - 3_600_000 + 3000).state).toBe('here')
  })

  test('is known from the answers, whatever the clock of the device says', async () => {
    const seen = (operator_seen_ago: unknown) => ({ data: { ...news(0).data, operator_seen_ago } })
    const { sync, clock, idleFor } = openApp(createServer(seen(2000), seen(20_000), 'offline', news(0), seen('?')))
    await idleFor(3000)
    expect(sync.operator.value).toEqual({ state: 'here', seenAt: clock.now() - 2000, ago: 2000 })
    clock.pass(3000)
    await idleFor(3000)
    expect(operatorText(sync.status.value, sync.operator.value, clock.now())).toEqual({ text: 'visto 20 s fa', warn: true })
    // Without the network the operator may well be there.
    clock.pass(3000)
    await idleFor(3000)
    expect(operatorText(sync.status.value, sync.operator.value, clock.now())).toEqual({ text: 'non si sa', warn: false })
    // A server that does not say it yet, or says nonsense, is no problem.
    for (const _ of [1, 2]) {
      clock.pass(3000)
      await idleFor(3000)
      expect(sync.status.value).toBe('online')
      expect(sync.operator.value).toEqual({ state: 'unknown' })
    }
  })

  test('is told of the cashier instead, in the same way', async () => {
    const { sync, clock, idleFor } = openApp(createServer({ data: { ...news(0).data, cashier_seen_ago: 20_000 } }, news(0)), createDevice('operator'))
    await idleFor(3000)
    expect(sync.cashier.value).toMatchObject({ state: 'away', ago: 20_000 })
    expect(sync.operator.value).toEqual({ state: 'unknown' })
    clock.pass(3000)
    await idleFor(3000)
    expect(sync.cashier.value).toEqual({ state: 'unknown' })
  })

  test('the time since they were seen is told in the unit that matters', () => {
    const text = (ago: number) => operatorText('online', { state: 'away', ago, seenAt: at - ago }, at).text
    expect([18_400, 185_000, 2 * 3_600_000, 30 * 3_600_000].map(text)).toEqual(['visto 18 s fa', 'visto 3 min fa', 'visto alle 18:41', 'visto il 13/08'])
  })

  test('the states of the orders are said to be old without the server, or without the operator', () => {
    const here = { state: 'here', ago: 0, seenAt: at } as const
    expect(freshnessText('online', at, here, at)).toMatchObject({ warn: false, text: expect.stringContaining('20:41') })
    expect(freshnessText('offline', at, here, at)).toMatchObject({ warn: true, text: expect.stringMatching(/possono non essere aggiornati.*20:41/) })
    expect(freshnessText('online', at, { state: 'away', ago: 60_000, seenAt: at - 60_000 }, at)).toMatchObject({ warn: true, text: expect.stringContaining('20:40') })
    expect(freshnessText('waiting', null, here, at).warn).toBe(true)
    // Not «alle 14/08».
    const later = at + 86_400_000
    for (const status of ['online', 'waiting', 'offline', 'failing'] as const) {
      expect(freshnessText(status, at, here, later).text).toMatch(/(al|del) 14\/08, 20:41/)
    }
    expect(freshnessText('online', later, { state: 'away', ago: 1, seenAt: at }, later).text).toContain('risalgono al 14/08, 20:41')
  })
})
