/** The operator's own move brings the next order under the finger, as expected: only the second half of a double tap has to be stopped. */
export const OWN_MOVE_MS = 350
/** What moves by itself, because of another device, has first to be noticed. */
export const SURPRISE_MS = 600
/** A nervous finger goes on tapping faster than this. */
const AGAIN_MS = 250

/** Tells the taps meant for an order from those that find it under the finger because it has just got there. */
export function createSteady(now: () => number = () => performance.now()) {
  const until = new Map<string, number>()
  const free = (id: string) => now() >= (until.get(id) ?? 0)
  const block = (id: string, ms: number, from = now()) => until.set(id, Math.max(until.get(id) ?? 0, from + ms))
  let tooSoon = false
  return {
    /** These have come where others were. */
    slid: (ids: string[], ms: number) => ids.forEach((id) => block(id, ms)),
    /**
     * A finger has touched this order, or something else: if it is too soon, that tap does not count, however long it lasts.
     * `at` is when it did: a busy device may notice it much later.
     */
    touched: (id: string | undefined, at = now()) => {
      tooSoon = id !== undefined && at < (until.get(id) ?? 0)
      if (tooSoon) block(id!, AGAIN_MS, at)
    },
    /** Whether a click counts. The keyboard touches nothing. */
    ready: (id: string, byTouch: boolean) => free(id) && !(byTouch && tooSoon),
    /** The orders that cannot be pressed yet, and in how long the first of them can. */
    blocked: () => {
      const still = [...until].filter(([id]) => !free(id))
      return { ids: new Set(still.map(([id]) => id)), next: Math.min(...still.map(([, time]) => time)) - now() }
    },
  }
}

export type Place = { left: number; top: number; right: number; bottom: number }

/** The orders that are now where there was a different one. Those that have not moved, or have gone to a free place, are not. */
export function slidUnder(before: Map<string, Place>, after: Map<string, Place>): string[] {
  const overlap = (a: Place, b: Place) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
  const places = [...before]
  return [...after].filter(([id, place]) => places.some(([other, was]) => other !== id && overlap(place, was))).map(([id]) => id)
}
