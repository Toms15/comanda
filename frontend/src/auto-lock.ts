import { ref } from 'vue'

const KEY = 'comanda.auto-lock-off'
/** From the preparations to the end of the night, and never until the same time of the next day. */
const LASTS_MS = 16 * 3_600_000

function recall() {
  try {
    return Number(localStorage.getItem(KEY) ?? NaN)
  } catch {
    return NaN
  }
}

const at = ref(recall())

/**
 * The user has said to have changed the settings of this device, so the screen stays on whatever the app can do. Only for the
 * evening: once it is over they have to be put back.
 */
export const isAutoLockOff = (now: number) => Math.abs(now - at.value) < LASTS_MS

export function rememberAutoLockOff() {
  at.value = Date.now()
  try {
    localStorage.setItem(KEY, String(at.value))
  } catch {
    // Storage is full or denied: asked again at the next start.
  }
}
