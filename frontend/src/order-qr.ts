import * as z from 'zod/mini'
import { operation as operationSchema, type OrderCreate } from './operations'
import { nameUuid } from './uuid'

// How an order goes from the cashier's screen to the operator's camera, without network:
//   ["comanda",1,"order",check,[id,evening,device,at,generation,number,customer,note,[[product,name,cents,quantity],…]]]
// or, when it is too long for one QR, the JSON of that last list cut in pieces, each with its place:
//   ["comanda",1,"order",check,"piece",1,3]
// It is JSON without the names of the fields. The UUIDs are the original ones, in base64url: 22 characters instead of 36. What is
// read is the very same operation the cashier has made, so wherever it arrives from it is one order.

const APP = 'comanda'
const VERSION = 1
/** Read at once by a real iPhone up to 1250 bytes: this leaves room for smaller screens and worse light. */
export const MAX_QR_BYTES = 1000
/** An order as long as the rules allow, all of emojis, needs fewer. */
const MAX_PIECES = 60
/** More than the largest QR can hold. */
const MAX_TEXT = 3000
/** Orders begun and never finished, at most. */
const MAX_BEGUN = 20
/** After this long out of sight, a QR already read counts as shown again. */
const GONE_MS = 1000

const bytes = (text: string) => new TextEncoder().encode(text).length
/** The same on every device. It tells a damaged content from a good one, and the pieces of an order from those of another. */
const checkOf = (content: string) => nameUuid('5b0d8f5e-3c54-4a0e-9d0f-2f6c1f0e7a11', content).slice(0, 8)

const shorten = (uuid: string) =>
  btoa(String.fromCharCode(...uuid.replaceAll('-', '').match(/../g)!.map((byte) => parseInt(byte, 16))))
    .replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
const lengthen = (short: string) =>
  [...atob(short.replaceAll('-', '+').replaceAll('_', '/'))]
    .map((character) => character.charCodeAt(0).toString(16).padStart(2, '0')).join('')
    .replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-')

/** The texts of the QRs that hold the order: nearly always one. */
export function orderQrs({ id, device, at, generation = 0, data }: OrderCreate): string[] {
  const { evening_id, number, customer, note = '', lines } = data
  const content = JSON.stringify([
    shorten(id), shorten(evening_id), shorten(device), at, generation, number, customer, note,
    lines.map(({ product_id, name, price_cents, quantity }) => [product_id, name, price_cents, quantity]),
  ])
  const head = `${JSON.stringify([APP, VERSION, 'order', checkOf(content)]).slice(0, -1)},`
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

/** Null unless it is an order that the cashier could have made, by the same rules as everywhere else. */
function readContent(content: unknown): OrderCreate | null {
  const fields = orderContent.safeParse(content).data
  if (!fields) return null
  const [id, evening, device, at, generation, number, customer, note, lines] = fields
  const order = operationSchema.safeParse({
    id: lengthen(id),
    type: 'order.create',
    author: 'cashier',
    device: lengthen(device),
    at,
    ...(generation !== 0 && { generation }),
    data: {
      evening_id: lengthen(evening),
      number,
      customer,
      ...(note !== '' && { note }),
      lines: lines.map(([product_id, name, price_cents, quantity]) => ({ product_id, name, price_cents, quantity })),
    },
  }).data
  return order?.type === 'order.create' ? order : null
}

const envelope = z.tuple([z.literal(APP), z.int()], z.unknown())
const check = z.string().check(z.regex(/^[0-9a-f]{8}$/))
const wholeOrder = z.tuple([z.literal(APP), z.literal(VERSION), z.literal('order'), check, z.array(z.unknown())])
const place = z.int().check(z.minimum(1), z.maximum(MAX_PIECES))
const pieceOfOrder = z
  .tuple([z.literal(APP), z.literal(VERSION), z.literal('order'), check, z.string(), place, place])
  .check(z.refine(([, , , , , index, count]) => count > 1 && index <= count))

const parse = (text: string): unknown => {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/** Why a QR is no order. `foreign`: it is not of this app. `newer`: this version does not know it. */
export type Unreadable = 'foreign' | 'damaged' | 'newer'
type Content = { order: OrderCreate } | { piece: string; index: number; count: number; check: string } | { problem: Unreadable }

function readQr(text: string): Content {
  if (text.length > MAX_TEXT || !text.startsWith(`["${APP}",`)) return { problem: 'foreign' }
  const data = parse(text)
  const [, version, type] = envelope.safeParse(data).data ?? []
  if (version === undefined || version < VERSION) return { problem: 'damaged' }
  if (version > VERSION || (typeof type === 'string' && type !== 'order')) return { problem: 'newer' }
  const piece = pieceOfOrder.safeParse(data).data
  if (piece) return { check: piece[3], piece: piece[4], index: piece[5], count: piece[6] }
  const whole = wholeOrder.safeParse(data).data
  const order = whole && checkOf(JSON.stringify(whole[4])) === whole[3] ? readContent(whole[4]) : null
  return order ? { order } : { problem: 'damaged' }
}

/** An order of which some QRs have been read: the places of the others. */
export type Begun = { missing: number[]; count: number }
/**
 * What a frame of the camera says. `repeated`: what is framed has already been read. `piece`: another part of an order, which is
 * nothing until all are here.
 */
export type Look = { state: 'nothing' | 'repeated' | 'piece' } | { state: 'order'; order: OrderCreate } | { state: Unreadable }

/**
 * Makes orders out of the QRs framed one after the other: the parts of an order in any order, more than once, and mixed with
 * those of others. The one just dealt with does not count again for as long as it stays in front of the camera.
 */
export function createOrderScan(now: () => number) {
  const begun = new Map<string, { texts: Set<string>; pieces: Map<number, string>; count: number }>()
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
      const content = readQr(text)
      if ('problem' in content) return { state: content.problem }
      if ('order' in content) return { state: 'order', order: content.order }

      const key = `${content.check} ${content.count}`
      const order = begun.get(key) ?? { texts: new Set(), pieces: new Map(), count: content.count }
      // The last one begun is the last to be given up.
      begun.delete(key)
      begun.set(key, order)
      if (begun.size > MAX_BEGUN) begun.delete(begun.keys().next().value!)
      order.texts.add(text)
      order.pieces.set(content.index, content.piece)
      if (order.pieces.size < order.count) return { state: 'piece' }
      begun.delete(key)
      const joined = Array.from({ length: order.count }, (_, index) => order.pieces.get(index + 1)).join('')
      const whole = checkOf(joined) === content.check ? readContent(parse(joined)) : null
      return whole ? { state: 'order', order: whole } : { state: 'damaged' }
    },
    /** The camera has just been turned on again: what was in front of it may still be there. */
    again() {
      if (last) last.at = now()
    },
    /** The last one last. */
    begun: (): Begun[] =>
      [...begun.values()].map(({ pieces, count }) => ({ count, missing: Array.from({ length: count }, (_, index) => index + 1).filter((index) => !pieces.has(index)) })),
  }
}
