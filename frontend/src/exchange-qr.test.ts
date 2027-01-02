import { describe, expect, test } from 'vitest'
import mergeCases from '../../shared/merge-cases.json'
import { cancelQrs, createScan, MAX_GROUP, MAX_QR_BYTES, orderQrs, stockQrs, type QrType, type StockOperation } from './exchange-qr'
import { adjustmentId, cancelId, type OrderCancel, type OrderCreate } from './operations'
import { nameUuid } from './uuid'

const example = mergeCases[0]!.operations[1] as OrderCreate
const bytes = (text: string) => new TextEncoder().encode(text).length
const random = () => crypto.randomUUID() as string

type Change = { lines?: number; name?: string; customer?: string; note?: string; generation?: number }
function makeOrder({ lines = 2, name = 'Panino con salsiccia', customer = 'Niccolò', note, generation }: Change = {}): OrderCreate {
  return {
    ...example,
    id: random(),
    device: random(),
    ...(generation && { generation }),
    data: {
      evening_id: random(),
      number: 147,
      customer,
      ...(note && { note }),
      lines: Array.from({ length: lines }, (_, index) => ({ product_id: index + 1, name, price_cents: 550 + index, quantity: (index % 9) + 1 })),
    },
  }
}
const large = (change: Change = {}) => makeOrder({ lines: 60, name: 'Piadina "crudo" e rucola 🥬', ...change })

function openScan(...wanted: QrType[]) {
  const clock = { now: 0 }
  const scan = createScan(wanted.length > 0 ? wanted : ['order', 'cancel'], () => clock.now)
  return { ...scan, clock, read: (...texts: string[]) => texts.map((text) => scan.look(text)) }
}

test.each([
  ['as the cashier makes them', {}],
  ['with a note and after a takeover', { note: 'Allergia: "sesamo" \\ arachidi, grazie è', generation: 12 }],
  ['with accents, emojis and other alphabets', { customer: 'Zoë 👩‍👩‍👧 Ğ 日本 <b>&amp;', note: '🍺'.repeat(140), name: 'Tè 🫖 «buono»' }],
])('what is read is the very same operation, %s', (_, change) => {
  const order = makeOrder(change)
  const [look] = openScan().read(...orderQrs(order)).slice(-1)
  expect(look).toEqual({ state: 'read', read: { type: 'order', order } })
})

test('the format never changes within its version: the other device may have been updated at another time', () => {
  expect(orderQrs(example)).toMatchInlineSnapshot(`
    [
      "["comanda",1,"order","02288f92",["oAAAAAAAQACAAAAAAAAAAQ","4AAAAAAAQACAAAAAAAAAAQ","0AAAAAAAQACAAAAAAAAAAQ",1786730460000,0,41,"Zoë 🍺","",[[1,"Acqua",100,2],[2,"Salamella",550,1]]]]",
    ]
  `)
})

test('a normal order is a single QR, well within what an iPhone reads', () => {
  const note = 'Senza cipolla in un panino, metà patatine senza sale: allergia al sesamo, avvisare chi è in cucina. Passa più tardi il papà, di nome Niccolò'
  const sizes = [1, 3, 8, 15].map((lines) => {
    const texts = orderQrs(makeOrder({ lines, customer: 'Massimiliano Bartolomeo della Rovere Con', note }))
    expect(texts).toHaveLength(1)
    return bytes(texts[0]!)
  })
  expect(sizes).toMatchInlineSnapshot(`
    [
      355,
      421,
      586,
      823,
    ]
  `)
})

test('a long one is cut in numbered pieces, none larger than what can be read', () => {
  const order = large()
  const texts = orderQrs(order)
  expect(texts.length).toBeGreaterThan(2)
  for (const text of texts) expect(bytes(text)).toBeLessThanOrEqual(MAX_QR_BYTES)
  // The longest there can be.
  const longest = orderQrs(large({ lines: 100, name: '👩'.repeat(40), customer: '👩'.repeat(40), note: '👩'.repeat(140) }))
  for (const text of longest) expect(bytes(text)).toBeLessThanOrEqual(MAX_QR_BYTES)
  expect(openScan().read(...longest).at(-1)).toMatchObject({ state: 'read' })
})

describe('the parts of an order', () => {
  test('are read in any order and more than once, mixed with those of another', () => {
    const [one, two] = [large(), large()]
    const [a, b] = [orderQrs(one), orderQrs(two)]
    expect(a).toHaveLength(b.length)
    const scan = openScan()
    const looks = scan.read(a[2]!, b[0]!, a[2]!, a[0]!, ...a.slice(3), b[0]!)
    expect(looks.map(({ state }) => state)).not.toContain('read')
    expect(looks[2]).toEqual({ state: 'repeated' })
    expect(scan.begun()).toEqual([{ type: 'order', count: b.length, missing: b.map((_, index) => index + 1).slice(1) }, { type: 'order', count: a.length, missing: [2] }])

    expect(scan.look(a[1]!)).toEqual({ state: 'read', read: { type: 'order', order: one } })
    expect(scan.read(...b.slice(1)).at(-1)).toEqual({ state: 'read', read: { type: 'order', order: two } })
    expect(scan.begun()).toEqual([])
  })

  test('make nothing if one of them has been changed', () => {
    const texts = orderQrs(large())
    texts[1] = texts[1]!.replace('crudo', 'cotto')
    expect(openScan().read(...texts).at(-1)).toEqual({ state: 'damaged' })
  })

  test('do not pile up', () => {
    const scan = openScan()
    for (let count = 0; count < 50; count++) scan.look(orderQrs(large())[0]!)
    expect(scan.begun().length).toBeLessThanOrEqual(20)
  })
})

describe('what is no order', () => {
  const good = orderQrs(makeOrder())[0]!
  test.each([
    ['a link', 'https://example.com', 'foreign'],
    ['another JSON', '{"type":"order"}', 'foreign'],
    ['nothing', '', 'foreign'],
    ['something endless', `["comanda",1,"order","${'a'.repeat(5000)}"]`, 'foreign'],
    ['a part of the text', good.slice(0, -20), 'damaged'],
    ['a changed name', good.replace('Niccolò', 'Nicolò'), 'damaged'],
    ['a version that makes no sense', '["comanda",0,"order"]', 'damaged'],
    ['a newer version', good.replace('"comanda",1', '"comanda",2'), 'newer'],
    ['a newer version of another shape', '["comanda",3,{"z":1}]', 'newer'],
    ['another type', '["comanda",1,"money","00000000",[]]', 'newer'],
    ['the stock, which is for the cashier', stockQrs([load()])[0]![0]!, 'misplaced'],
    ['a part of the stock', '["comanda",1,"stock","00000000","x",1,3]', 'misplaced'],
    ['something that only says to be the stock', '["comanda",1,"stock"]', 'damaged'],
    ['a piece out of its place', '["comanda",1,"order","00000000","x",4,3]', 'damaged'],
    ['too many pieces', '["comanda",1,"order","00000000","x",1,9999]', 'damaged'],
  ])('%s', (_, text, state) => {
    expect(openScan().look(text)).toEqual({ state })
  })

  test.each([
    ['no lines', { lines: [] }],
    ['a price below zero', { lines: [{ ...example.data.lines[0]!, price_cents: -1 }] }],
    ['a blank name', { customer: '  ' }],
    ['a note too long', { note: 'a'.repeat(141) }],
    ['a number that is not one', { number: 0 }],
  ])('an order the cashier could never make: %s', (_, change) => {
    const order = { ...example, data: { ...example.data, ...change } } as OrderCreate
    expect(openScan().look(orderQrs(order)[0]!)).toEqual({ state: 'damaged' })
  })
})

test('a QR left in front of the camera counts once, and again only after it has been away', () => {
  const [text] = orderQrs(makeOrder()) as [string]
  const scan = openScan()
  expect(scan.look(text).state).toBe('read')
  scan.clock.now = 60_000
  scan.again()
  expect(scan.look(text).state).toBe('repeated')
  scan.clock.now += 500
  expect(scan.look(null).state).toBe('repeated')
  expect(scan.look(text).state).toBe('repeated')
  scan.clock.now += 1001
  expect(scan.look(null).state).toBe('nothing')
  expect(scan.look(text).state).toBe('read')
})

const at = example.at
const device = random()
const load = (more: object = {}, quantity = 20): StockOperation =>
  ({ id: random(), type: 'stock.movement', author: 'operator', device, at, data: { product_id: 12, kind: 'load', quantity, sequence: 3 }, ...more }) as StockOperation

describe('a cancellation', () => {
  const orderId = example.id
  const cancel = (data: object = {}, more: object = {}) =>
    ({ id: cancelId(orderId), type: 'order.cancel', author: 'cashier', device, at, data: { order_id: orderId, restock: false, ...data }, ...more }) as OrderCancel
  const slip = { number: 41, customer: 'Zoë 🍺' }

  test.each([
    ['as simple as it can be', cancel()],
    ['with its pieces back, a reason and after a takeover', cancel({ restock: true, reason: 'Allergia "grave" \\ <b>è 🍺' }, { generation: 7 })],
    ['of an order known to have been delivered', cancel({ money: 'kept' })],
  ])('is read as the very same operation, with what to call the order by: %s', (_, operation) => {
    const texts = cancelQrs(operation, slip)
    expect(texts).toHaveLength(1)
    expect(openScan().read(...texts)).toEqual([{ state: 'read', read: { type: 'cancel', cancel: operation, slip } }])
  })

  test('has a format that never changes, and is always a single QR', () => {
    const fixed = cancel({ restock: true, reason: 'Ha cambiato idea' }, { device: example.device })
    expect(cancelQrs(fixed, slip)).toMatchInlineSnapshot(`
      [
        "["comanda",1,"cancel","80275cda",["oAAAAAAAQACAAAAAAAAAAQ","0AAAAAAAQACAAAAAAAAAAQ",1786730460000,0,1,"","Ha cambiato idea",41,"Zoë 🍺"]]",
      ]
    `)
    const longest = cancelQrs(cancel({ reason: '👩'.repeat(140) }, { generation: 999_999 }), { number: 999_999, customer: '👩'.repeat(40) })
    expect(longest).toHaveLength(1)
    expect([bytes(cancelQrs(fixed, slip)[0]!), bytes(longest[0]!)]).toMatchInlineSnapshot(`
      [
        140,
        844,
      ]
    `)
  })

  test.each([
    ['money and pieces back at once', cancel({ restock: true, money: 'kept' }), slip],
    ['an outcome that does not exist', cancel({ money: 'lost' }), slip],
    ['a reason too long', cancel({ reason: 'a'.repeat(141) }), slip],
    ['no name to call', cancel(), { number: 41, customer: ' ' }],
    ['a slip that is not one', cancel(), { number: 0, customer: 'Ada' }],
  ])('the cashier could never make is nothing: %s', (_, operation, name) => {
    expect(openScan().read(...cancelQrs(operation, name))).toEqual([{ state: 'damaged' }])
  })

  test('is for the operator', () => {
    expect(openScan('stock').read(...cancelQrs(cancel(), slip), ...orderQrs(large()))[0]).toEqual({ state: 'misplaced' })
    expect(openScan('stock').look(orderQrs(large())[0]!)).toEqual({ state: 'misplaced' })
  })
})

describe('the stock', () => {
  const first = load({ generation: 2 })
  const correction = load({ at: at + 1, data: { product_id: 12, kind: 'correction', quantity: -5, corrects: first.id } })
  const status = (data: object, more: object = {}) => load({ type: 'product.status', at: at - 60_000, data: { product_id: 9, status: 'sold_out', sequence: 1, ...data }, ...more })
  const count = load({ id: adjustmentId(12, 4), type: 'stock.adjustment', data: { product_id: 12, quantity: -3, sequence: 4 } })
  const many = (length: number) => Array.from({ length }, (_, index) => load({ at: at + index * 100_000, data: { product_id: index + 1, kind: 'load', quantity: 20, sequence: index + 1 } }))

  test('is read as the very same operations, of whatever device they are', () => {
    const operations = [first, correction, status({}), status({ status: 'reworking', expected: 30 }, { device: random(), generation: 1 }), status({ status: 'available' }), count]
    const [texts, ...others] = stockQrs(operations)
    expect(others).toEqual([])
    expect(openScan('stock').read(...texts!)).toEqual([{ state: 'read', read: { type: 'stock', operations, group: 1, groups: 1 } }])
  })

  test('has a format that never changes', () => {
    const made = { device: example.device, generation: 2 }
    const fixed = load({ ...made, id: example.id })
    expect(stockQrs([fixed, load({ ...made, id: example.data.evening_id, at: at + 5, data: { product_id: 12, kind: 'correction', quantity: -5, corrects: fixed.id } }), status({ status: 'reworking', expected: 30 }, { ...made, id: example.device }), { ...count, device: example.device } as StockOperation])).toMatchInlineSnapshot(`
      [
        [
          "["comanda",1,"stock","3b59255b",[1,1,1786730400000,[["0AAAAAAAQACAAAAAAAAAAQ",2],["0AAAAAAAQACAAAAAAAAAAQ",0]],[[0,"oAAAAAAAQACAAAAAAAAAAQ",0,60000,12,20,3],[1,"4AAAAAAAQACAAAAAAAAAAQ",0,60005,12,-5,"oAAAAAAAQACAAAAAAAAAAQ"],[2,"0AAAAAAAQACAAAAAAAAAAQ",0,0,9,1,1,30],[3,1,60000,12,-3,4]]]]",
        ],
      ]
    `)
  })

  test('of a whole evening is in several QRs, and nothing of it is lost', () => {
    const operations = many(MAX_GROUP * 2 + 10)
    const groups = stockQrs(operations)
    const scan = openScan('stock')
    const reads = groups.flatMap((texts) => scan.read(...texts)).flatMap((look) => (look.state === 'read' ? look.read : []))
    expect(reads.map((read) => read.type === 'stock' && [read.group, read.groups])).toEqual([[1, 3], [2, 3], [3, 3]])
    expect(reads.flatMap((read) => (read.type === 'stock' ? read.operations : []))).toEqual(operations)
    for (const text of groups.flat()) expect(bytes(text)).toBeLessThanOrEqual(MAX_QR_BYTES)
    expect([1, 5, 15, 60, MAX_GROUP].map((length) => stockQrs(many(length))[0]!.map(bytes))).toMatchInlineSnapshot(`
      [
        [
          125,
        ],
        [
          305,
        ],
        [
          772,
        ],
        [
          998,
          998,
          998,
          183,
        ],
        [
          998,
          998,
          998,
          998,
          998,
          998,
          998,
          998,
          40,
        ],
      ]
    `)
  })

  test.each([
    ['a load of nothing', [load({}, 0)]],
    ['one wrong among the others', [load(), load({}, 1000)]],
    ['a count of no difference', [{ ...count, data: { ...count.data, quantity: 0 } } as StockOperation]],
    ['a state with too many expected', [status({ status: 'reworking', expected: 1000 })]],
  ])('the operator could never say is nothing: %s', (_, operations) => {
    expect(openScan('stock').read(...stockQrs(operations)[0]!)).toEqual([{ state: 'damaged' }])
  })

  test.each([
    ['a device that is not there', [1, 1, at, [], [[3, 0, 0, 1, 5, 1]]]],
    ['a group out of its place', [2, 1, at, [['oAAAAAAAQACAAAAAAAAAAQ', 0]], [[3, 0, 0, 1, 5, 1]]]],
    ['an unknown row', [1, 1, at, [['oAAAAAAAQACAAAAAAAAAAQ', 0]], [[4, 0, 0, 1, 5, 1]]]],
    ['a negative time', [1, 1, at, [['oAAAAAAAQACAAAAAAAAAAQ', 0]], [[3, 0, -1, 1, 5, 1]]]],
    ['no rows', [1, 1, at, [], []]],
  ])('made by hand is nothing: %s', (_, content) => {
    const text = JSON.stringify(content)
    const check = nameUuid('5b0d8f5e-3c54-4a0e-9d0f-2f6c1f0e7a11', text).slice(0, 8)
    expect(openScan('stock').look(`["comanda",1,"stock","${check}",${text}]`)).toEqual({ state: 'damaged' })
  })
})
