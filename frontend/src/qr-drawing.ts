import { encode } from 'uqr'

/** The black squares of a QR as the path of an SVG, `size` units wide. The standard asks for an empty border of 4. */
export function drawQr(text: string): { path: string; size: number; version: number } {
  const { data, size, version } = encode(text, { ecc: 'M', boostEcc: false, border: 4 })
  const path = data.flatMap((row, y) => row.map((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : ''))).join('')
  return { path, size, version }
}
