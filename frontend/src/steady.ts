/** After something has moved, less than this and a tap was meant for what was there before. */
const MOVED_MS = 600
/** A nervous finger goes on tapping faster than this. */
const AGAIN_MS = 400

/** Tells the taps meant for what is on the screen from those that find something else under the finger. */
export function createSteady(now: () => number = () => performance.now()) {
  let until = 0
  return {
    /** What can be pressed has changed place. */
    moved: () => void (until = Math.max(until, now() + MOVED_MS)),
    /** A finger has touched the screen: if it is too soon, it has to stop before anything can be pressed again. */
    touched: () => {
      if (now() < until) until = Math.max(until, now() + AGAIN_MS)
    },
    ready: () => now() >= until,
  }
}

/** True if any item is no longer where it was. More items after the last one move nothing. */
export const hasMoved = (before: string[], after: string[]) => before.some((id, index) => after[index] !== id)
