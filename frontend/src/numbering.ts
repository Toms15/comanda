import { MAX_NUMBER } from './operations'

/**
 * The number of the next paper slip: the one after the last used on this device. A device that has not confirmed any order
 * of this evening, because it has just received them, goes on from the highest it knows.
 */
export function nextNumber(firstNumber: number, lastUsed: number | null, known: number[]): number {
  const last = lastUsed ?? known.reduce((highest, number) => Math.max(highest, number), firstNumber - 1)
  return last < MAX_NUMBER ? last + 1 : 1
}
