import * as z from 'zod/mini'
import { cancelId, adjustmentId, operation as operationSchema, PRODUCT_STATUSES, slipSchema, type Operation, type OrderCancel, type OrderCreate, type ProductStatusChange, type StockAdjustment, type StockMovement } from './operations'
import { nameUuid } from './uuid'

// What goes from the screen of one device to the camera of the other, without network. There are three types:
//   ["comanda",1,"order",check,[id,evening,device,at,generation,number,customer,note,[[product,name,cents,quantity],…]]]
//   ["comanda",1,"cancel",check,[order,device,at,generation,restock,money,reason,number,customer]]
//   ["comanda",1,"stock",check,[group,groups,at,[[device,generation],…],[operation,…]]]
// or, when the content is too long for one QR, the JSON of that last list cut in pieces, each with its place:
//   ["comanda",1,"order",check,"piece",1,3]
// It is JSON without the names of the fields. The UUIDs are the original ones, in base64url: 22 characters instead of 36. What is
// read is the very same operation the other device has made, so wherever it arrives from it counts once.
//
// A cancellation also says the number and the customer: whoever reads it may not know the order yet. Its `restock` is 0 or 1, and
// what there is not (`money`, `reason`) is an empty text. Its id comes from the order.
//
// The stock goes to the cashier: each operation is one of these, where `device` is a place in the list of devices, and the time goes from `at` on.
//   [0,id,device,time,product,quantity,sequence]           a load
//   [1,id,device,time,product,quantity,load]               a correction of a load
//   [2,id,device,time,product,status,sequence,expected]    a state: 0 available, 1 being remade, 2 sold out. `expected` is 0 if nobody knows
//   [3,device,time,product,difference,sequence]            a count, whose id comes from the product and the sequence
// More operations than `MAX_GROUP` are more contents, each on its own: that is what `group` and `groups` are for.
//
// An app that knows only the orders says of the others that they are of a newer version.

const APP = 'comanda'
const VERSION = 1
/** Read at once by a real iPhone up to 1250 bytes: this leaves room for smaller screens and worse light. */
export const MAX_QR_BYTES = 1000
/** An order as long as the rules allow, all of emojis, needs fewer. So does a whole group of the stock. */
const MAX_PIECES = 60
/** More than the largest QR can hold. */
const MAX_TEXT = 3000
/** Contents begun and never finished, at most. */
const MAX_BEGUN = 20
/** After this long out of sight, a QR already read counts as shown again. */
const GONE_MS = 1000
/** Of the operations about the stock read together: about eight QRs, which is as many as somebody reads one after the other. */
export const MAX_GROUP = 150

const bytes = (text: string) => new TextEncoder().encode(text).length
/** The same on every device. It tells a damaged content from a good one, and the pieces of one content from those of another. */
const checkOf = (content: string) => nameUuid('5b0d8f5e-3c54-4a0e-9d0f-2f6c1f0e7a11', content).slice(0, 8)

const shorten = (uuid: string) =>
  btoa(String.fromCharCode(...uuid.replaceAll('-', '').match(/../g)!.map((byte) => parseInt(byte, 16))))
    .replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
const lengthen = (short: string) =>
  [...atob(short.replaceAll('-', '+').replaceAll('_', '/'))]
    .map((character) => character.charCodeAt(0).toString(16).padStart(2, '0')).join('')
    .replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-')

/** The texts of the QRs that hold the order: nearly always one. */
export type QrType = 'order' | 'cancel' | 'stock'
/** The number of the slip and the name to call: what tells an order to who works on it. */
export type Slip = { number: number; customer: string }
/** What the operator says about the stock. The counts of the admin are not among them: those come from the server. */
export type StockOperation = StockMovement | ProductStatusChange | StockAdjustment

export const orderQrs = ({ id, device, at, generation = 0, data: { evening_id, number, customer, note = '', lines } }: OrderCreate): string[] =>
  split('order', [
    shorten(id), shorten(evening_id), shorten(device), at, generation, number, customer, note,
    lines.map(({ product_id, name, price_cents, quantity }) => [product_id, name, price_cents, quantity]),
  ])

export const cancelQrs = ({ device, at, generation = 0, data: { order_id, restock, money, reason = '' } }: OrderCancel, { number, customer }: Slip): string[] =>
  split('cancel', [shorten(order_id), shorten(device), at, generation, restock ? 1 : 0, money ?? '', reason, number, customer])

/** One list of QRs for each group. */
export function stockQrs(operations: StockOperation[]): string[][] {
  const groups = Array.from({ length: Math.ceil(operations.length / MAX_GROUP) }, (_, index) => operations.slice(index * MAX_GROUP, (index + 1) * MAX_GROUP))
  return groups.map((group, index) => {
    const start = Math.min(...group.map(({ at }) => at))
    const devices: [string, number][] = []
    const placeOf = ({ device, generation = 0 }: Operation) => {
      const found = devices.findIndex(([id, other]) => id === shorten(device) && other === generation)
      return found >= 0 ? found : devices.push([shorten(device), generation]) - 1
    }
    const rows = group.map((operation) => {
      const { id, type, data } = operation
      const made = [placeOf(operation), operation.at - start, data.product_id]
      if (type === 'stock.adjustment') return [3, ...made, data.quantity, data.sequence]
      if (type === 'product.status') return [2, shorten(id), ...made, PRODUCT_STATUSES.indexOf(data.status), data.sequence, data.expected ?? 0]
      return data.kind === 'load' ? [0, shorten(id), ...made, data.quantity, data.sequence] : [1, shorten(id), ...made, data.quantity, shorten(data.corrects)]
    })
    return split('stock', [index + 1, groups.length, start, devices, rows])
  })
}

/** One QR, or as many as it takes. */
function split(type: QrType, fields: unknown[]): string[] {
  const content = JSON.stringify(fields)
  const head = `${JSON.stringify([APP, VERSION, type, checkOf(content)]).slice(0, -1)},`
  const whole = `${head}${content}]`
  if (bytes(whole) <= MAX_QR_BYTES) return [whole]
  const room = MAX_QR_BYTES - bytes(`${head}"",99,99]`)
  const pieces = ['']
  let used = 0
  // By character: half an emoji would not survive.
  for (const character of content) {
    const size = bytes(JSON.stringify(character)) - 2
    if (used + size > room) {
      pieces.push('')
      used = 0
    }
    pieces[pieces.length - 1] += character
    used += size
  }
  return pieces.map((piece, index) => `${head}${JSON.stringify(piece)},${index + 1},${pieces.length}]`)
}

const short = z.string().check(z.regex(/^[\w-]{22}$/))
const orderContent = z.tuple([
  short, short, short, z.number(), z.number(), z.number(), z.string(), z.string(),
  z.array(z.tuple([z.number(), z.string(), z.number(), z.number()])).check(z.maxLength(100)),
])

/** What a QR, or all the parts of it, say. */
export type Read = { type: 'order'; order: OrderCreate } | { type: 'cancel'; cancel: OrderCancel; slip: Slip } | { type: 'stock'; operations: StockOperation[]; group: number; groups: number }

/** All of them null unless it is something the other device could have made, by the same rules as everywhere else. */
const READERS: Record<QrType, (content: unknown) => Read | null> = { order: readOrder, cancel: readCancel, stock: readStock }

const generationOf = (generation: number) => generation !== 0 && { generation }

function readOrder(content: unknown): Read | null {
  const fields = orderContent.safeParse(content).data
  if (!fields) return null
  const [id, evening, device, at, generation, number, customer, note, lines] = fields
  const order = operationSchema.safeParse({
    id: lengthen(id),
    type: 'order.create',
    author: 'cashier',
    device: lengthen(device),
    at,
    ...generationOf(generation),
    data: {
      evening_id: lengthen(evening),
      number,
      customer,
      ...(note !== '' && { note }),
      lines: lines.map(([product_id, name, price_cents, quantity]) => ({ product_id, name, price_cents, quantity })),
    },
  }).data
  return order?.type === 'order.create' ? { type: 'order', order } : null
}

const cancelContent = z.tuple([short, short, z.number(), z.number(), z.union([z.literal(0), z.literal(1)]), z.string(), z.string(), slipSchema.shape.number, slipSchema.shape.customer])

function readCancel(content: unknown): Read | null {
  const fields = cancelContent.safeParse(content).data
  if (!fields) return null
  const [order, device, at, generation, restock, money, reason, number, customer] = fields
  const order_id = lengthen(order)
  const cancel = operationSchema.safeParse({
    id: cancelId(order_id),
    type: 'order.cancel',
    author: 'cashier',
    device: lengthen(device),
    at,
    ...generationOf(generation),
    data: { order_id, restock: restock === 1, ...(reason !== '' && { reason }), ...(money !== '' && { money }) },
  }).data
  return cancel?.type === 'order.cancel' ? { type: 'cancel', cancel, slip: { number, customer } } : null
}

const made = [z.int().check(z.nonnegative()), z.int().check(z.nonnegative()), z.number()] as const
const stockRow = z.union([
  z.tuple([z.literal(0), short, ...made, z.number(), z.number()]),
  z.tuple([z.literal(1), short, ...made, z.number(), short]),
  z.tuple([z.literal(2), short, ...made, z.int().check(z.minimum(0), z.maximum(PRODUCT_STATUSES.length - 1)), z.number(), z.number()]),
  z.tuple([z.literal(3), ...made, z.number(), z.number()]),
])
const group = z.int().check(z.minimum(1), z.maximum(999))
const stockContent = z
  .tuple([group, group, z.number(), z.array(z.tuple([short, z.number()])).check(z.maxLength(MAX_GROUP)), z.array(stockRow).check(z.minLength(1), z.maxLength(MAX_GROUP))])
  .check(z.refine(([index, count]) => index <= count))

function readStock(content: unknown): Read | null {
  const fields = stockContent.safeParse(content).data
  if (!fields) return null
  const [index, groups, start, devices, rows] = fields
  const operations = rows.map((row) => readRow(row, start, devices))
  // One that is wrong makes all of it suspect.
  return operations.every((operation) => operation !== null) ? { type: 'stock', operations, group: index, groups } : null
}

function readRow(row: z.infer<typeof stockRow>, start: number, devices: [string, number][]): StockOperation | null {
  const [place, time, product_id] = row[0] === 3 ? [row[1], row[2], row[3]] : [row[2], row[3], row[4]]
  const maker = devices[place]
  if (!maker) return null
  const fields = { author: 'operator', device: lengthen(maker[0]), at: start + time, ...generationOf(maker[1]) }
  const operation = operationSchema.safeParse({ ...fields, ...saidBy(row, product_id) }).data
  return operation && 'product_id' in operation.data ? (operation as StockOperation) : null
}

function saidBy(row: z.infer<typeof stockRow>, product_id: number) {
  switch (row[0]) {
    case 0:
      return { id: lengthen(row[1]), type: 'stock.movement', data: { product_id, kind: 'load', quantity: row[5], sequence: row[6] } }
    case 1:
      return { id: lengthen(row[1]), type: 'stock.movement', data: { product_id, kind: 'correction', quantity: row[5], corrects: lengthen(row[6]) } }
    case 2:
      return { id: lengthen(row[1]), type: 'product.status', data: { product_id, status: PRODUCT_STATUSES[row[5]], sequence: row[6], ...(row[7] !== 0 && { expected: row[7] }) } }
    case 3: {
      const sequence = row[5]
      return { id: adjustmentId(product_id, sequence), type: 'stock.adjustment', data: { product_id, quantity: row[4], sequence } }
    }
  }
}

const envelope = z.tuple([z.literal(APP), z.int()], z.unknown())
const check = z.string().check(z.regex(/^[0-9a-f]{8}$/))
const qrType = z.enum(['order', 'cancel', 'stock'])
const wholeContent = z.tuple([z.literal(APP), z.literal(VERSION), qrType, check, z.array(z.unknown())])
const place = z.int().check(z.minimum(1), z.maximum(MAX_PIECES))
const pieceOfContent = z
  .tuple([z.literal(APP), z.literal(VERSION), qrType, check, z.string(), place, place])
  .check(z.refine(([, , , , , index, count]) => count > 1 && index <= count))

const parse = (text: string): unknown => {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/** Why nothing can be done with a QR. `foreign`: it is not of this app. `newer`: this version does not know it. `misplaced`: it is for the other device. */
export type Unreadable = 'foreign' | 'damaged' | 'newer' | 'misplaced'
type Content = { read: Read } | { type: QrType; piece: string; index: number; count: number; check: string } | { problem: Unreadable }

function readQr(text: string, wanted: readonly QrType[]): Content {
  if (text.length > MAX_TEXT || !text.startsWith(`["${APP}",`)) return { problem: 'foreign' }
  const data = parse(text)
  const [, version, type] = envelope.safeParse(data).data ?? []
  if (version === undefined || version < VERSION) return { problem: 'damaged' }
  const known = qrType.safeParse(type).data
  if (version > VERSION || (typeof type === 'string' && !known)) return { problem: 'newer' }
  const piece = pieceOfContent.safeParse(data).data
  const whole = wholeContent.safeParse(data).data
  // Also of a single part: nobody has to read them all to be told.
  if (known && !wanted.includes(known)) return { problem: piece || whole ? 'misplaced' : 'damaged' }
  if (piece) return { type: piece[2], check: piece[3], piece: piece[4], index: piece[5], count: piece[6] }
  const read = whole && checkOf(JSON.stringify(whole[4])) === whole[3] ? READERS[whole[2]](whole[4]) : null
  return read ? { read } : { problem: 'damaged' }
}

/** Something of which some QRs have been read: the places of the others. */
export type Begun = { type: QrType; missing: number[]; count: number }
/**
 * What a frame of the camera says. `repeated`: what is framed has already been read. `piece`: another part of something, which is
 * nothing until all are here. `read`: there it is.
 */
export type Look = { state: 'nothing' | 'repeated' | 'piece' } | { state: 'read'; read: Read } | { state: Unreadable }

/**
 * Makes operations out of the QRs framed one after the other, of the types this device has to read: the parts of each in any order, more than once, and mixed with
 * those of others. The one just dealt with does not count again for as long as it stays in front of the camera.
 */
export function createScan(wanted: readonly QrType[], now: () => number) {
  const begun = new Map<string, { type: QrType; texts: Set<string>; pieces: Map<number, string>; count: number }>()
  /** The last one read, when it was last in sight, and whether it has nothing more to say. */
  let last: { text: string; at: number; repeated: boolean } | null = null

  const isRepeated = (text: string) => last?.text === text || [...begun.values()].some(({ texts }) => texts.has(text))

  return {
    look(text: string | null): Look {
      const inSight = last !== null && now() - last.at <= GONE_MS
      // The camera often misses a frame or two.
      if (text === null) return { state: inSight && last!.repeated ? 'repeated' : 'nothing' }
      if (last && !inSight && last.text === text) last = null
      if (isRepeated(text)) {
        last = { text, at: now(), repeated: true }
        return { state: 'repeated' }
      }
      last = { text, at: now(), repeated: false }
      const content = readQr(text, wanted)
      if ('problem' in content) return { state: content.problem }
      if ('read' in content) return { state: 'read', read: content.read }

      const key = `${content.type} ${content.check} ${content.count}`
      const parts = begun.get(key) ?? { type: content.type, texts: new Set(), pieces: new Map(), count: content.count }
      // The last one begun is the last to be given up.
      begun.delete(key)
      begun.set(key, parts)
      if (begun.size > MAX_BEGUN) begun.delete(begun.keys().next().value!)
      parts.texts.add(text)
      parts.pieces.set(content.index, content.piece)
      if (parts.pieces.size < parts.count) return { state: 'piece' }
      begun.delete(key)
      const joined = Array.from({ length: parts.count }, (_, index) => parts.pieces.get(index + 1)).join('')
      const read = checkOf(joined) === content.check ? READERS[content.type](parse(joined)) : null
      return read ? { state: 'read', read } : { state: 'damaged' }
    },
    /** The camera has just been turned on again: what was in front of it may still be there. */
    again() {
      if (last) last.at = now()
    },
    /** The last one last. */
    begun: (): Begun[] =>
      [...begun.values()].map(({ type, pieces, count }) => ({ type, count, missing: Array.from({ length: count }, (_, index) => index + 1).filter((index) => !pieces.has(index)) })),
  }
}
