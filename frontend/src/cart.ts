import type { CategoryOnSale, Product } from './on-sale'
import { MAX_QUANTITY } from './operations'

/** A product with the name and the price it is sold at, in whole cents. */
export type Line = { productId: number; name: string; priceCents: number; quantity: number }

/** An order that has not been confirmed, to be read and made again elsewhere. */
export type Draft = { lines: Line[]; customer: string; note: string; totalCents: number }

/** Something the cashier has to know before confirming, because the cart is no longer what it was. */
export type CartChange =
  | { kind: 'price'; name: string; from: number; to: number }
  | { kind: 'name'; from: string; to: string }
  | { kind: 'gone'; name: string }

/** What is really in the cart, without the lines taken down to zero. */
export const inCart = (lines: Line[]) => lines.filter(({ quantity }) => quantity > 0)

/** One more of a product tapped in the price list. */
export function addProduct(lines: Line[], { id: productId, name, priceCents }: Product): Line[] {
  if (lines.some((line) => line.productId === productId)) return inCart(addOne(lines, productId))
  return [...inCart(lines), { productId, name, priceCents, quantity: 1 }]
}

export const addOne = (lines: Line[], productId: number): Line[] =>
  lines.map((line) =>
    line.productId === productId ? { ...line, quantity: Math.min(line.quantity + 1, MAX_QUANTITY) } : line,
  )

/** At zero the line stays where it is: the next one must not end up under a finger that is still tapping. */
export const removeOne = (lines: Line[], productId: number): Line[] =>
  lines.map((line) => (line.productId === productId ? { ...line, quantity: Math.max(line.quantity - 1, 0) } : line))

/** The cart with the names and prices of now, without what is no longer on sale, and what is different. */
export function followPriceList(lines: Line[], priceList: CategoryOnSale[]): { lines: Line[]; changes: CartChange[] } {
  const onSale = new Map(priceList.flatMap(({ products }) => products).map((product) => [product.id, product]))
  const changes: CartChange[] = []
  const followed = lines.flatMap((line) => {
    const product = onSale.get(line.productId)
    if (line.quantity > 0) {
      if (!product) changes.push({ kind: 'gone', name: line.name })
      else {
        const { name, priceCents } = product
        if (name !== line.name) changes.push({ kind: 'name', from: line.name, to: name })
        if (priceCents !== line.priceCents) changes.push({ kind: 'price', name, from: line.priceCents, to: priceCents })
      }
    }
    return product ? { ...line, name: product.name, priceCents: product.priceCents } : []
  })
  return { lines: followed, changes }
}

export const totalCents = (lines: Line[]) => lines.reduce((sum, line) => sum + line.priceCents * line.quantity, 0)

export const countOf = (lines: Line[], productId: number) =>
  lines.find((line) => line.productId === productId)?.quantity ?? 0

export const countAll = (lines: Line[]) => lines.reduce((sum, line) => sum + line.quantity, 0)
