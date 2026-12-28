import type { Product } from './on-sale'

/** A product with the name and the price it is sold at, in whole cents. */
export type Line = { productId: number; name: string; priceCents: number; quantity: number }

/**
 * One more of a product, as the price list shows it now. What is already in the cart never changes by itself: if the price
 * is different the new one gets a line of its own, so the total is always the one the cashier has seen.
 */
export function addProduct(lines: Line[], { id: productId, name, priceCents }: Product): Line[] {
  const same = lines.findIndex(
    (line) => line.productId === productId && line.name === name && line.priceCents === priceCents,
  )
  if (same < 0) return [...lines, { productId, name, priceCents, quantity: 1 }]
  return lines.map((line, index) => (index === same ? { ...line, quantity: line.quantity + 1 } : line))
}

/** One less in a line, which goes away with the last one. */
export const removeOne = (lines: Line[], index: number): Line[] =>
  lines.flatMap((line, at) => {
    if (at !== index) return line
    return line.quantity > 1 ? { ...line, quantity: line.quantity - 1 } : []
  })

export const totalCents = (lines: Line[]) => lines.reduce((sum, line) => sum + line.priceCents * line.quantity, 0)

export const countOf = (lines: Line[], productId: number) =>
  lines.reduce((sum, line) => sum + (line.productId === productId ? line.quantity : 0), 0)

export const countAll = (lines: Line[]) => lines.reduce((sum, line) => sum + line.quantity, 0)
