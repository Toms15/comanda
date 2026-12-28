/**
 * Invented orders for the QR reading trial, as large as real ones: they hold what the spec puts in an order QR.
 * This is not the format of the real exchange. The content never changes, so the device that reads an order
 * can tell on its own whether it is identical to the one shown by the other.
 */

/** Different products in the order: the last size nearly fills the largest QR with error correction M. */
export const TRIAL_SIZES = [1, 3, 5, 8, 10, 12, 15, 18] as const

/** What a large but realistic order holds. */
export const REALISTIC_SIZE = 8

const PRODUCTS = [
  'Panino con salsiccia',
  'Patatine fritte',
  'Birra media chiara',
  'Acqua naturale 50 cl',
  'Piadina crudo e rucola',
  'Tè freddo alla pesca',
  'Hamburger e cheddar',
  'Caffè macchiato',
]

const NOTE =
  'Senza cipolla in un panino, metà patatine senza sale: allergia al sesamo, avvisare chi è in cucina. Passa più tardi il papà, di nome Niccolò'

export function trialOrder(products: number): string {
  return JSON.stringify({
    type: 'order',
    operation: trialId(1),
    order: trialId(2),
    evening: trialId(3),
    device: trialId(4),
    number: 147,
    customer: 'Niccolò Bianchi',
    note: NOTE,
    at: '2026-07-18T20:42:13.482Z',
    lines: Array.from({ length: products }, (_, index) => ({
      id: trialId(index + 5),
      name: PRODUCTS[index % PRODUCTS.length],
      quantity: (index % 4) + 1,
      price: 150 + index * 50,
    })),
  })
}

/** The size of the trial order with exactly this content, or null. */
export function recognizeTrialOrder(text: string): number | null {
  return TRIAL_SIZES.find((products) => trialOrder(products) === text) ?? null
}

/** Always the same UUID for the same seed, but with digits as varied as those of a real one. */
function trialId(seed: number): string {
  let state = seed * 0x9e3779b1
  const digits = Array.from({ length: 32 }, () => {
    state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x6d2b79f5) >>> 0
    return (state >>> 28).toString(16)
  }).join('')
  return `${digits.slice(0, 8)}-${digits.slice(8, 12)}-4${digits.slice(13, 16)}-a${digits.slice(17, 20)}-${digits.slice(20)}`
}
