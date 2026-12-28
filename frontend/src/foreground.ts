import { watch } from 'vue'
import type { Session, User } from './session'
import type { Sync } from './sync'

/** The admin works on the server: only the others have local data. */
export const worksOffline = (user: User | null) => user?.role === 'cashier' || user?.role === 'operator'

/** Keeps syncing while the app is visible and used by the cashier or the operator. */
export function syncInForeground(sync: Sync, session: Session) {
  const update = () => {
    if (worksOffline(session.user.value) && document.visibilityState === 'visible') sync.start()
    else sync.stop()
  }
  watch(() => session.user.value?.role, update, { immediate: true })
  document.addEventListener('visibilitychange', update)
  // Only a hint to try at once instead of waiting for the next attempt: the status depends on its outcome.
  window.addEventListener('online', update)
}
