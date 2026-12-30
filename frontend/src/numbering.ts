import { MAX_NUMBER } from './operations'

export const numberAfter = (number: number) => (number < MAX_NUMBER ? number + 1 : 1)

/**
 * The number of the next paper slip: the one after the last used on this device, even if others were higher. A device that
 * has not confirmed any order of this evening, because it has just received them, goes on from the highest it knows.
 */
export const nextNumber = (firstNumber: number, lastUsed: number | null, known: number[]): number =>
  numberAfter(lastUsed ?? known.reduce((highest, number) => Math.max(highest, number), firstNumber - 1))

/** One digit more, without the zeros printed in front, or null if no slip has such a long number. */
export function typeDigit(typed: string, digit: string): string | null {
  const text = `${typed}${digit}`.replace(/^0+(?=\d)/, '')
  return Number(text) <= MAX_NUMBER ? text : null
}

export const TOO_HIGH = `Il numero più alto possibile è ${MAX_NUMBER}.`

/** The number typed by the cashier, or what is wrong with it. The same numbers the server accepts. */
export function readSlip(typed: string): { number: number } | { problem: string } {
  if (!typed) return { problem: 'Scrivi il numero stampato sul foglietto.' }
  const number = Number(typed)
  if (number === 0) return { problem: 'Lo zero non va bene: si parte da 1.' }
  return number <= MAX_NUMBER ? { number } : { problem: TOO_HIGH }
}
