import { readonly, shallowRef, type Ref } from 'vue'
import type { ApiResult } from './api'
import type { Clock } from './clock'
import type { LocalStore } from './local-store'
import { readSyncPage } from './sync-page'

/** The outcome of the last attempt, never a guess: `waiting` until there is one. */
export type SyncStatus =
  | 'waiting'
  | 'online'
  /** The server did not answer in time. */
  | 'offline'
  /** The server answered with an error. */
  | 'failing'
  /** The answer made no sense, so nothing was saved. */
  | 'invalid'
  /** The session is over, or belongs to another role. */
  | 'signed-out'
  /** This device cannot read or save its own data. */
  | 'storage'

/** Runs the task when no other tab is running one. */
export type Exclusive = <T>(task: () => Promise<T>) => Promise<T>

export type Sync = {
  status: Readonly<Ref<SyncStatus>>
  /** Syncs now, then keeps going. Called again, it drops the attempt in progress and starts over. */
  start: () => void
  stop: () => void
}

type Options = {
  /** Rejects when the server cannot be reached. */
  send: (body: { cursor: number }, signal: AbortSignal) => Promise<ApiResult>
  store: LocalStore
  exclusive: Exclusive
  clock: Clock
}

const INTERVAL = 3000
const MAX_INTERVAL = 15_000
const TIMEOUT = 10_000

/** Keeps the local data up to date with the server. Whatever happens to one attempt, another one follows. */
export function createSync({ send, store, exclusive, clock }: Options): Sync {
  const status = shallowRef<SyncStatus>('waiting')
  let running: AbortController | null = null

  /** Receives one page. `more` means that there is another one. */
  const receivePage = async (stopped: AbortSignal): Promise<SyncStatus | 'more'> => {
    // Stopped while another tab had its turn.
    if (stopped.aborted) return 'waiting'
    const attempt = new AbortController()
    const giveUp = () => attempt.abort()
    stopped.addEventListener('abort', giveUp)
    /** What to blame if the current step fails or never ends. */
    let blame: SyncStatus = 'storage'

    const receive = async () => {
      const { cursor } = await store.syncState()
      blame = 'offline'
      const { status, data } = await send({ cursor }, attempt.signal)
      if (status === 401 || status === 403) return 'signed-out'
      if (status !== 200) return 'failing'
      const page = readSyncPage(data, cursor)
      if (!page) return 'invalid'
      if (attempt.signal.aborted) return blame
      blame = 'storage'
      await store.applyPage(cursor, page, clock.now())
      return page.more ? 'more' : 'online'
    }

    try {
      // The limit also covers the storage, which in Safari can stop answering.
      return await Promise.race([receive(), clock.sleep(TIMEOUT, attempt.signal).then(() => blame)])
    } catch (error) {
      if (blame === 'storage') console.error('Local data not available', error)
      return blame
    } finally {
      stopped.removeEventListener('abort', giveUp)
      attempt.abort()
    }
  }

  const run = async (stopped: AbortSignal) => {
    let failures = 0
    while (!stopped.aborted) {
      const outcome = await exclusive(() => receivePage(stopped)).catch((error: unknown): SyncStatus => {
        console.error('Turn between tabs not available', error)
        return 'failing'
      })
      if (stopped.aborted) return
      if (outcome === 'more') continue

      status.value = outcome
      failures = outcome === 'online' ? 0 : failures + 1
      await clock.sleep(Math.min(INTERVAL * 2 ** Math.max(failures - 1, 0), MAX_INTERVAL), stopped)
    }
  }

  return {
    status: readonly(status),
    start() {
      running?.abort()
      running = new AbortController()
      void run(running.signal)
    },
    stop() {
      running?.abort()
      running = null
      // From now on the last outcome says nothing about the present.
      status.value = 'waiting'
    },
  }
}
