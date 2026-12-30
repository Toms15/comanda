/** Beyond this the cashier is warned. The app of the operator syncs every 3 seconds. */
export const AWAY_MS = 15_000
/** The time an answer takes varies: two times closer than this may be the same sync of the operator. */
const SAME_MS = 1000

/**
 * What the last answer of the server said about the operator. `seenAt` is by the clock of this device, `ago` is how long
 * before the answer that was. `unsteady`: back after being away, but seen only once.
 */
export type OperatorContact =
  | { state: 'unknown' }
  | { state: 'never' }
  | { state: 'here' | 'unsteady' | 'away'; seenAt: number; ago: number }

/**
 * `ago` is what the server says in an answer received at `at`: null if it has never seen the operator, undefined if it does
 * not say. It counts how long it was at the time of the answer, so a slow answer never looks like an absent operator.
 * After an absence one sync is not enough: a device that gets through every 16 seconds would turn the warning on and off.
 */
export function followOperator(before: OperatorContact, ago: number | null | undefined, at: number): OperatorContact {
  if (ago === undefined) return { state: 'unknown' }
  if (ago === null) return { state: 'never' }
  const seenAt = at - ago
  if (ago > AWAY_MS) return { state: 'away', seenAt, ago }
  if (before.state !== 'away' && before.state !== 'unsteady') return { state: 'here', seenAt, ago }
  // The clock of this device may have been set back in the meantime.
  const since = Math.abs(seenAt - before.seenAt)
  if (since <= SAME_MS) return { ...before, ago }
  return { state: since <= AWAY_MS ? 'here' : 'unsteady', seenAt, ago }
}
