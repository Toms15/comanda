import type { LocalStore, Unsent } from './local-store'
import { worksOffline } from './foreground'
import type { Session } from './session'
import type { Sync } from './sync'

/** In Safari the local database can stop answering. */
const READ_MS = 3000

/** `unsent`: what stops it, or has to be said before. `unknown`: the local data cannot be read. `failed`: the server did not do it. */
export type Leaving = { state: 'left' } | { state: 'unsent'; unsent: Unsent } | { state: 'unknown' } | { state: 'failed'; problem: string }

export const mustStay = ({ queued, doubtful }: Unsent) => queued > 0 || doubtful

type Options = { session: Pick<Session, 'user' | 'logout'>; store: Pick<LocalStore, 'unsent'>; sync: Pick<Sync, 'start' | 'stop' | 'now'> }

/**
 * Signs out, unless something still has to be sent: nobody else could send it. It looks at the database itself, in turn with
 * whatever is being saved, and not at what the screen says. `accepted`: the user knows that the refused operations stay here.
 */
export async function leave({ session, store, sync }: Options, accepted = false): Promise<Leaving> {
  // The admin has nothing here.
  const local = worksOffline(session.user.value)
  if (local) {
    const found = await look(store)
    if (!found) return { state: 'unknown' }
    if (mustStay(found)) {
      sync.now()
      return { state: 'unsent', unsent: found }
    }
    if (found.refused > 0 && !accepted) return { state: 'unsent', unsent: found }
    // An order received from now on would have to be confirmed to the server, which would no longer listen.
    sync.stop()
    const again = await look(store)
    if (!again || mustStay(again)) {
      sync.start()
      return again ? { state: 'unsent', unsent: again } : { state: 'unknown' }
    }
  }
  const problem = await session.logout()
  if (problem === null) return { state: 'left' }
  if (local) sync.start()
  return { state: 'failed', problem }
}

async function look(store: Options['store']): Promise<Unsent | null> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const limit = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), READ_MS)))
  try {
    return await Promise.race([store.unsent(), limit])
  } catch (error) {
    console.error('Local data not available', error)
    return null
  } finally {
    clearTimeout(timer)
  }
}
