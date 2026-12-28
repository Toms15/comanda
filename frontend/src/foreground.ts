import { watch } from 'vue'
import type { Session } from './session'
import type { Sync } from './sync'

/** Keeps syncing while the app is visible and used by the cashier or the operator. The admin works on the server. */
export function syncInForeground(sync: Sync, session: Session) {
  const update = () => {
    const role = session.user.value?.role
    if ((role === 'cashier' || role === 'operator') && document.visibilityState === 'visible') sync.start()
    else sync.stop()
  }
  watch(() => session.user.value?.role, update, { immediate: true })
  document.addEventListener('visibilitychange', update)
  // Only a hint to try at once instead of waiting for the next attempt: the status depends on its outcome.
  window.addEventListener('online', update)
}
