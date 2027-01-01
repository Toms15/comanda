import { readonly, ref } from 'vue'

const KEY = 'comanda.auto-lock-off'

function recall() {
  try {
    return localStorage.getItem(KEY) !== null
  } catch {
    return false
  }
}

const off = ref(recall())
/** The user says to have changed the settings of this device, so the screen stays on whatever the app can do. */
export const autoLockOff = readonly(off)

export function rememberAutoLockOff() {
  off.value = true
  try {
    localStorage.setItem(KEY, 'true')
  } catch {
    // Storage is full or denied: asked again at the next start.
  }
}
