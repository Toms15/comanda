import type { Exclusive } from './sync'

const LOCK = 'comanda.sync'
/** Longer than any turn of a tab that is alive: see TIMEOUT in sync.ts. */
const LONGEST_WAIT = 30_000

/**
 * One turn at a time among all the tabs of this browser. A tab frozen in the background may never give its turn back:
 * after a while it is taken away, and what that tab does later is discarded because the cursor has moved.
 */
export const oneTabAtATime: Exclusive = async (task) => {
  const wait = new AbortController()
  const timer = setTimeout(() => wait.abort(), LONGEST_WAIT)
  try {
    return await takeTurn({ signal: wait.signal }, () => {
      clearTimeout(timer)
      return task()
    })
  } catch (error) {
    if (!wait.signal.aborted) throw error
    return takeTurn({ steal: true }, task)
  }
}

async function takeTurn<T>(options: LockOptions, task: () => Promise<T>): Promise<T> {
  let turn: Promise<T> | undefined
  try {
    return await navigator.locks.request(LOCK, options, () => (turn = task()))
  } catch (error) {
    // The turn was taken away by another tab, but the task had started: its outcome still counts.
    if (turn) return turn
    throw error
  }
}
