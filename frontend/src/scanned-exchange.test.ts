import Dexie from 'dexie'
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb'
import { describe, expect, test } from 'vitest'
import { bases } from '../../shared/malformed-operations.json'
import mergeCases from '../../shared/merge-cases.json'
import qrExchange from '../../shared/qr-exchange.json'
import { cancelQrs, createScan, orderQrs, stockQrs, type StockOperation } from './exchange-qr'
import { NotAtWork, openDatabase } from './local-store'
import { adjustmentId, cancelId, senderOf, type Operation, type OrderCancel, type OrderCreate, type Queued } from './operations'
import type { Role } from './session'
import { category, createDatabase, createDevice, createServer, news, openApp, product, type Reply } from './sync-fakes'

const [evening, order] = mergeCases[0]!.operations as [Operation, OrderCreate]
const entry = (data: unknown) => ({ type: 'operation', data })
const list = [category(1, 'Bibite'), product(1, 'Acqua', 100, { initial_quantity: 10 })]
const DEVICE = 'd0000000-0000-4000-8000-0000000000fe'
const uuid = (number: number) => `b0000000-0000-4000-8000-${String(number).padStart(12, '0')}`

const cancel = { ...order, id: cancelId(order.id), type: 'order.cancel', generation: 3, data: { order_id: order.id, restock: true, reason: 'Allergia di Zoë' } } as OrderCancel
const slip = { number: 41, customer: 'Zoë 🍺' }
const said = (id: string, type: string, data: object, more: object = {}) => ({ id, type, author: 'operator', device: DEVICE, at: order.at, data: { product_id: 1, ...data }, ...more }) as StockOperation
const load = said(uuid(1), 'stock.movement', { kind: 'load', quantity: 20, sequence: 1 }, { generation: 2 })
const correction = said(uuid(2), 'stock.movement', { kind: 'correction', quantity: -5, corrects: load.id }, { at: order.at + 1 })
const reworking = said(uuid(3), 'product.status', { status: 'reworking', sequence: 2, expected: 30 }, { generation: 2, at: order.at + 2 })
const count = said(adjustmentId(1, 1), 'stock.adjustment', { quantity: -3, sequence: 1 })

const fromQr = (operation: Operation): Queued => ({ ...operation, via: 'qr' })
const KNOWS = ['order.create', 'order.cancel', 'stock.movement', 'product.status']

function open(role: Role, db = createDatabase()) {
  const store = createDevice(role, db)
  const talk = async (...replies: Reply[]) => {
    const server = createServer(...replies)
    const app = openApp(server, store)
    await app.idleFor(3000)
    app.sync.stop()
    return server.sent.flat() as Queued[]
  }
  const queue = async () => (await db.queue.toArray()).map(({ type, via }) => (via ? `${type} ${via}` : type))
  const stock = async () => {
    const item = (await store.priceList())[0]!.products[0]!
    return [item.stock!.quantity, item.status, item.expected]
  }
  const told = async () => (await store.stockNews())?.items.map(({ kind, quantity }) => `${kind} ${quantity}`) ?? []
  return { db, store, talk, queue, stock, told }
}
const older = (role: Role): Reply => ({ operations = [], cursor }) => ({
  data: {
    ...news(cursor).data,
    accepted: operations.filter(({ author }) => author === role).map(({ id }) => id),
    refused: operations.filter(({ author }) => author !== role).map(({ id }) => ({ id, reason: 'role' })),
    types: [...KNOWS, 'order.create:qr'],
  },
})
const replaced: Reply = ({ cursor, seat }) => ({ data: { ...news(cursor).data, seat: { role: seat!.role, active: false, generation: 1, since_ago: 0, seen_ago: 0, queued: 0 } } })

test('what each role can read is the same as on the server, and is sent by who has read it', () => {
  const read = (operation: Operation) => {
    const scan = createScan(['order', 'cancel', 'stock'], () => 0)
    const text = operation.type === 'order.create' ? orderQrs(operation) : operation.type === 'order.cancel' ? cancelQrs(operation, slip) : stockQrs([operation as StockOperation])[0]!
    const look = scan.look(text[0]!)
    if (look.state !== 'read') throw new Error(look.state)
    return look.read.type === 'order' ? look.read.order : look.read.type === 'cancel' ? look.read.cancel : look.read.operations[0]
  }
  for (const role of ['operator', 'cashier'] as const) {
    for (const name of qrExchange[role] as (keyof typeof bases)[]) {
      const operation = bases[name] as Operation
      expect(read(operation)).toEqual(operation)
      expect(senderOf(fromQr(operation))).toBe(role)
    }
  }
})

describe('a cancellation read from a QR', () => {
  test('stops an order that is here at once, and its pieces go back', async () => {
    const { store, queue, talk, stock } = open('operator')
    await talk(news(4, [...list, entry(evening), entry(order)]))
    await talk()
    await store.moveOrder(order.id, 'new', 'ready')
    expect(await stock()).toEqual([8, 'available', null])
    expect(await store.importCancel(cancel, slip)).toMatchObject({ known: false, order: { number: 41, status: 'ready', cancellation: { reason: 'Allergia di Zoë', restock: true, seen: false } } })
    expect(await stock()).toEqual([10, 'available', null])
    expect(await queue()).toEqual(['order.status', 'order.cancel qr'])
    expect(await store.unknownCancelled()).toEqual([])
    // As the cashier has made it, reason and generation included.
    expect((await talk()).at(-1)).toEqual(fromQr(cancel))
  })

  test('of an order that is not here waits for it, and until then can be seen and confirmed by number and name', async () => {
    const { store, talk } = open('operator')
    expect(await store.importCancel(cancel, slip)).toEqual({ known: false, order: null, slip })
    expect(await store.orders()).toEqual([])
    expect(await store.unknownCancelled()).toEqual([{ id: order.id, at: cancel.at, reason: 'Allergia di Zoë', ...slip }])
    await store.seeCancellation(order.id)
    expect(await store.unknownCancelled()).toEqual([])
    // Nothing to be told of again, nor to ring for.
    await talk(news(4, [...list, entry(evening), entry(order)]))
    expect(await store.orders()).toMatchObject([{ number: 41, cancellation: { seen: true }, arrival: null }])
  })

  test.each([['from a QR', true], ['from the server', false]])('applies to the order that arrives later %s, still to be seen, and the name it was called by is forgotten', async (_, byQr) => {
    const { db, store, talk } = open('operator')
    await talk(news(2, list))
    await store.importCancel(cancel, slip)
    if (byQr) expect(await store.importOrder(order)).toMatchObject({ known: false, order: { cancellation: { seen: false } } })
    else await talk(news(4, [entry(evening), entry(order)]))
    expect(await store.unknownCancelled()).toEqual([])
    expect(await store.orders()).toMatchObject([{ cancellation: { seen: false, reason: 'Allergia di Zoë' } }])
    expect((await db.orders.get(order.id))!.slip).toBeUndefined()
  })

  test('counts once, whichever way it arrives first and however often', async () => {
    const first = open('operator')
    await first.talk(news(4, [...list, entry(evening), entry(order)]))
    await Promise.all([first.store.importCancel(cancel, slip), first.store.importCancel(cancel, slip)])
    expect((await first.queue()).filter((type) => type === 'order.cancel qr')).toHaveLength(1)
    await first.talk(news(5, [entry(cancel)]))

    const second = open('operator')
    await second.talk(news(5, [...list, entry(evening), entry(order), entry(cancel)]))
    await second.talk()
    expect(await second.store.importCancel(cancel, slip)).toMatchObject({ known: true })
    expect(await second.queue()).toEqual([])
    // Its card says who it is.
    expect((await second.db.orders.get(order.id))!.slip).toBeUndefined()
    for (const { stock, store } of [first, second]) {
      expect(await stock()).toEqual([10, 'available', null])
      expect(await store.orders()).toHaveLength(1)
    }
  })

  test('already told by the server, without its order, gets the number and the name from the QR, until it is seen', async () => {
    const { db, store, talk, queue } = open('operator')
    await talk(news(3, [...list, entry(cancel)]))
    expect(await store.unknownCancelled()).toEqual([])
    expect(await store.importCancel(cancel, slip)).toEqual({ known: true, order: null, slip })
    // Nothing to send: the server has it.
    expect(await queue()).toEqual([])
    const told = [{ id: order.id, at: cancel.at, reason: 'Allergia di Zoë', ...slip }]
    for (const { store } of [open('operator', db), open('operator', db)]) expect(await store.unknownCancelled()).toEqual(told)

    await store.seeCancellation(order.id)
    await store.importCancel(cancel, slip)
    expect(await store.unknownCancelled()).toEqual([])
    const confirmed = open('operator')
    await confirmed.db.orders.put({ id: order.id, cancel, cancelSeen: true })
    await confirmed.store.importCancel(cancel, slip)
    expect((await confirmed.db.orders.get(order.id))!.slip).toBeUndefined()
    await talk(news(5, [entry(evening), entry(order)]))
    await store.importCancel(cancel, slip)
    expect((await db.orders.get(order.id))!.slip).toBeUndefined()
  })

  test('belongs to the operator who has read it, until it is sent', async () => {
    const { db, store } = open('operator')
    await store.importCancel(cancel, slip)
    expect(await store.unsent()).toMatchObject({ queued: 1 })
    expect(await store.claims()).toEqual([{ role: 'operator', username: 'mario', count: 1 }])
    expect(await store.admit({ username: 'cassa', role: 'cashier' })).toHaveLength(1)
    expect(await createDevice('cashier', db).pending(10)).toEqual([])
  })

  test('goes again from here if the server has lost it, after its order', async () => {
    const { store, talk } = open('operator')
    await talk(news(2, list))
    await store.importCancel(cancel, slip)
    await store.importOrder(order)
    await talk()
    const sent = await talk({ status: 409 }, news(3, list))
    expect(sent.map(({ type, via }) => [type, via])).toEqual([['order.create', 'qr'], ['order.cancel', 'qr'], ['order.received', undefined]])
  })

  test('refused by an older server goes again by itself once one knows it', async () => {
    const { store, talk } = open('operator')
    await store.importCancel(cancel, slip)
    await talk(older('operator'), older('operator'))
    expect(await store.refused()).toBe(1)
    expect(await talk(({ cursor }) => ({ data: { ...news(cursor).data, types: [...KNOWS, 'order.cancel:qr'] } }))).toEqual([fromQr(cancel)])
    expect(await store.refused()).toBe(0)
  })
})

describe('the stock read from the QR of the operator', () => {
  const all = [load, correction, reworking, count]

  test('changes what can be sold at once, is announced once, and is the same after the server says it too', async () => {
    const { store, talk, stock, told, queue } = open('cashier')
    await talk(news(2, list))
    expect(await store.importStock(all)).toEqual(all)
    expect(await stock()).toEqual([22, 'reworking', 30])
    // A count is no news, as always.
    expect(await told()).toEqual(['movement 20', 'movement -5', 'state 0'])
    expect(await queue()).toEqual(['stock.movement qr', 'stock.movement qr', 'product.status qr', 'stock.adjustment qr'])
    await store.seeNews(reworking.id)
    expect(await talk(news(6, all.map(entry)))).toEqual(all.map(fromQr))
    expect(await stock()).toEqual([22, 'reworking', 30])
    expect((await store.stockNews())!.seen).toBe(true)
  })

  test('already arrived from the server changes and announces nothing', async () => {
    const { store, talk, stock, told, queue } = open('cashier')
    await talk(news(6, [...list, ...all.map(entry)]))
    expect(await store.importStock(all)).toEqual([])
    expect([await stock(), await told(), await queue()]).toEqual([[22, 'reworking', 30], [], []])
  })

  test('has the same result in whatever order, also if read in part and again', async () => {
    for (const turns of [[all], [[...all].reverse()], [[reworking], [correction, count], all], [[correction], [load, reworking], [count], all]]) {
      const { store, talk, stock, queue } = open('cashier')
      await talk(news(2, list))
      for (const turn of turns) await store.importStock(turn)
      expect(await stock()).toEqual([22, 'reworking', 30])
      expect(await queue()).toHaveLength(4)
    }
  })

  test('of an operator who has been replaced adds up, but what the next one has said of the product stays', async () => {
    const { store, talk, stock, queue, told } = open('cashier')
    const later = said(uuid(9), 'product.status', { status: 'sold_out', sequence: 1 }, { generation: 5 })
    await talk(news(3, [...list, entry(later)]))
    await store.importStock([load, reworking])
    expect(await stock()).toEqual([30, 'sold_out', null])
    expect(await told()).toEqual(['movement 20'])
    expect(await queue()).toEqual(['stock.movement qr'])
  })

  test('is sent after the orders already made, and before the closing and the orders that follow', async () => {
    const { store, talk } = open('cashier')
    await talk(news(2, list))
    const sell = (number: number) => store.confirmOrder({ id: crypto.randomUUID(), number, customer: 'Ada', note: '', lines: [{ productId: 1, name: 'Acqua', priceCents: 100, quantity: 1 }] })
    await store.openEvening(1)
    await sell(1)
    await store.importStock([load])
    await sell(2)
    const { id } = (await store.evening())!
    await store.closeEvening(id, await store.unfinished(id))
    await store.importStock([reworking])
    expect((await talk()).map(({ type }) => type)).toEqual(['evening.open', 'order.create', 'stock.movement', 'order.create', 'product.status', 'evening.close'])
  })

  test('belongs to the cashier who has read it, until it is sent', async () => {
    const { db, store } = open('cashier')
    await store.importStock([load])
    expect(await store.unsent()).toMatchObject({ queued: 1 })
    expect(await store.claims()).toEqual([{ role: 'cashier', username: 'mario', count: 1 }])
    expect(await store.admit({ username: 'cucina', role: 'operator' })).toHaveLength(1)
    expect(await createDevice('operator', db).pending(10)).toEqual([])
  })

  test('goes again from here if the server has lost it, also after it had said it back', async () => {
    const { store, talk, stock } = open('cashier')
    await talk(news(2, list))
    await store.importStock(all)
    await talk(news(6, all.map(entry)))
    const sent = await talk({ status: 409 }, news(3, list))
    expect(sent).toHaveLength(4)
    expect(sent).toEqual(expect.arrayContaining(all.map(fromQr)))
    expect(await stock()).toEqual([22, 'reworking', 30])
  })

  test('refused by an older server stays here with its effect, and goes again by itself once one knows it', async () => {
    const { store, talk, stock } = open('cashier')
    await talk(news(2, list))
    await store.importStock([load])
    await talk(older('cashier'), older('cashier'))
    expect([await store.refused(), (await stock())[0]]).toEqual([1, 30])
    expect(await talk(({ cursor }) => ({ data: { ...news(cursor).data, types: [...KNOWS, 'stock.movement:qr'] } }))).toEqual([fromQr(load)])
  })
})

test('nothing is read on a device that is not at work, nor by the other role', async () => {
  const [operator, cashier] = [open('operator'), open('cashier')]
  for (const { talk } of [operator, cashier]) {
    await talk(news(2, list), replaced)
    await talk(replaced)
  }
  for (const { store } of [operator, open('cashier')]) await expect(store.importCancel(cancel, slip)).rejects.toThrow(NotAtWork)
  for (const { store } of [cashier, open('operator')]) await expect(store.importStock([load])).rejects.toThrow(NotAtWork)
  for (const { queue } of [operator, cashier]) expect(await queue()).toEqual([])
})

describe('what the cashier may still not have', () => {
  const ids = async ({ store }: ReturnType<typeof open>) => {
    const { operations, onServer } = await store.stockToPass()
    return [operations.length, onServer.length]
  }

  test('is all there is until it is known otherwise, then only what is new, also after a restart', async () => {
    const device = open('operator')
    await device.talk(news(2, list))
    await device.store.loadStock(1, 20)
    await device.store.setProductStatus(1, 'sold_out')
    expect(await ids(device)).toEqual([2, 0])
    await device.talk()
    expect(await ids(device)).toEqual([2, 2])
    await device.store.passStock((await device.store.stockToPass()).onServer)
    expect(await ids(device)).toEqual([0, 0])
    await device.store.loadStock(1, 10)
    const again = open('operator', device.db)
    expect((await again.store.stockToPass()).operations).toMatchObject([{ type: 'stock.movement', data: { quantity: 10 } }])
  })

  test('holds only the last state of a product, every movement, and never what the admin has counted', async () => {
    const device = open('operator')
    const byAdmin = { ...said(adjustmentId(1, 2), 'stock.adjustment', { quantity: 4, sequence: 2 }), author: 'admin' }
    await device.talk(news(7, [...list, entry(load), entry(correction), entry(reworking), entry(count), entry(byAdmin)]))
    await device.store.setProductStatus(1, 'sold_out')
    expect((await device.store.stockToPass()).operations.map(({ type }) => type).sort()).toEqual(['product.status', 'stock.adjustment', 'stock.movement', 'stock.movement'])
  })

  test('is never taken for passed while it is here, refused, or the server may have lost it', async () => {
    const device = open('operator')
    await device.talk(news(2, list))
    await device.store.loadStock(1, 20)
    await device.talk(({ operations = [], cursor }) => ({ data: { ...news(cursor).data, accepted: [], refused: operations.map(({ id }) => ({ id, reason: 'malformed' })) } }))
    expect(await ids(device)).toEqual([1, 0])
    await device.store.retryRefused()
    await device.talk()
    expect(await ids(device)).toEqual([1, 1])
    await device.db.meta.put('operator', 'doubtful')
    expect(await ids(device)).toEqual([1, 0])
  })
})

describe('the cancellations the operator may still not have', () => {
  const toPass = async ({ store }: ReturnType<typeof open>) => (await store.trackedOrders()).map(({ cancelToPass, cancelDelivery, qrShown }) => [cancelToPass, cancelDelivery, qrShown])

  test('are those made or arrived here from now on, until the operator has them', async () => {
    const device = open('cashier')
    await device.talk(news(4, [...list, entry(evening), entry(order)]))
    await device.store.markQrShown(order.id, 'order')
    expect(await toPass(device)).toEqual([[false, null, true]])
    await device.store.cancelOrder(order.id, 'new', { restock: false, reason: 'Ha cambiato idea', money: null })
    // Another QR, still to be shown.
    expect(await toPass(device)).toEqual([[true, 'queued', false]])
    expect(await device.store.forQr(order.id)).toMatchObject({ create: order, cancel: { data: { reason: 'Ha cambiato idea' } } })
    await device.store.markQrShown(order.id, 'cancel')
    await device.talk()
    expect(await toPass(device)).toEqual([[true, 'server', true]])
    await device.store.passCancels([order.id])
    expect(await toPass(device)).toEqual([[false, 'server', true]])
  })

  test('are also those the previous app had still to send, and only those', async () => {
    const options = { indexedDB: new IDBFactory(), IDBKeyRange }
    const old = new Dexie('comanda', options)
    old.version(10).stores({
      categories: 'id', products: 'id', meta: '', evenings: 'id', orders: 'id, evening, unconfirmed', queue: '++, id', refused: 'id', movements: 'id, productId, operation.at', productStates: 'id',
    })
    const made = [1, 2, 3].map((number) => {
      const create = { ...order, id: uuid(number), at: order.at + number }
      return { create, cancel: { ...cancel, id: cancelId(create.id), data: { order_id: create.id, restock: true } } }
    })
    await old.table('orders').bulkAdd(made.map(({ create, cancel }) => ({ id: create.id, evening: create.data.evening_id, create, cancel })))
    await old.table('queue').add(made[0]!.cancel)
    await old.table('refused').add({ id: made[1]!.cancel.id, reason: 'malformed', operation: made[1]!.cancel })
    await old.table('meta').put({ cursor: 5, syncedAt: 5 }, 'sync')
    old.close()

    const device = open('cashier', openDatabase(options))
    expect(await toPass(device)).toEqual([[true, 'queued', false], [true, 'refused', false], [false, 'server', false]])
    expect(await device.queue()).toEqual(['order.cancel'])
    // Once sent the operator may still not have them.
    await device.talk()
    expect((await toPass(device))[0]).toEqual([true, 'server', false])
    expect((await device.store.syncState()).cursor).toBe(5)
  })

  test('are not those of a device that has just received everything', async () => {
    const device = open('cashier')
    await device.talk(news(5, [...list, entry(evening), entry(order), entry(cancel)]))
    expect(await toPass(device)).toEqual([[false, 'server', false]])
  })

  test('that come from another device of the cashier are told too', async () => {
    const device = open('cashier')
    await device.talk(news(4, [...list, entry(evening), entry(order)]))
    await device.talk(news(5, [entry(cancel)]))
    expect(await toPass(device)).toEqual([[true, 'server', false]])
  })
})
