import { readonly, shallowRef, type Ref } from 'vue'
import type { ApiResult } from './api'
import { createBlocks } from './blocks'
import type { Clock } from './clock'
import type { LocalStore } from './local-store'
import { followContact, type Contact } from './contact'
import { OPERATION_TYPES, senderOf, type Queued } from './operations'
import type { Reach } from './passing'
import { readAwaited, readSeat, type Awaited, type Rival, type SeatRequest } from './seat'
import type { Role } from './session'
import { isOurRefusal, readAnswers, readSeen, readTheirCursor, readSyncPage, readTypes, type SyncPage } from './sync-page'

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
  /** Only for the cashier, and true only while the status is `online`: without the server nobody knows. */
  operator: Readonly<Ref<Contact>>
  /** The same of the cashier, only for the operator. */
  cashier: Readonly<Ref<Contact>>
  /** What the device at work in the other role has saved of the log, as of the last answer: another object at each of them. */
  reach: Readonly<Ref<Reach>>
  /**
   * The server is taking long to answer, or did the last time: what it said before may no longer be true. The status says so
   * only when the attempt is given up.
   */
  slow: Readonly<Ref<boolean>>
  /** The device that works in place of this one, as of the last answer. Null if there is none, or nobody has said it yet. */
  rival: Readonly<Ref<Rival | null>>
  /** The devices that were replaced and may still have something to send. Only for the operator, who counts the stock. */
  awaited: Readonly<Ref<readonly Awaited[]>>
  /** Syncs now, then keeps going. Called again, it drops the attempt in progress and starts over. */
  start: () => void
  stop: () => void
  /** Something has just been done on this device: syncs at once, or as soon as the attempt in progress ends. */
  now: () => void
}

/**
 * The role is that of who sends the operations: the server refuses them all if another user has signed in meanwhile. `types` are the
 * operations this version understands.
 */
export type SyncRequest = { cursor: number; types: readonly string[]; seat?: SeatRequest; role?: Role; operations?: Queued[] }

type Options = {
  /** Rejects when the server cannot be reached. */
  send: (body: SyncRequest, signal: AbortSignal) => Promise<ApiResult>
  store: LocalStore
  exclusive: Exclusive
  clock: Clock
}

/** Everything received so far from cursor zero, to take the place of the data received up to `replaces`. */
type Rebuild = { replaces: number; page: SyncPage }

const INTERVAL = 3000
const MAX_INTERVAL = 15_000
const TIMEOUT = 10_000
const SLOW = 3000
/** The session or its token is over, or the cursor means nothing: the server has not even looked at the operations. So with our own 403. */
const NOT_LOOKED_AT = [401, 409, 419]

/** Keeps the local data up to date with the server. Whatever happens to one attempt, another one follows. */
export function createSync({ send, store, exclusive, clock }: Options): Sync {
  const status = shallowRef<SyncStatus>('waiting')
  const operator = shallowRef<Contact>({ state: 'unknown' })
  const cashier = shallowRef<Contact>({ state: 'unknown' })
  const reach = shallowRef<Reach>({ mine: null, theirs: null })
  const rival = shallowRef<Rival | null>(null)
  const awaited = shallowRef<Awaited[]>([])
  const slow = shallowRef(false)
  const blocks = createBlocks(store.pending)
  let running: AbortController | null = null
  let wake = () => {}
  let again = false
  /** The last page said that there are others. */
  let reading = false

  /** Sends a block of the queue and receives one page. With `more`, or a rebuild to go on with, there is another one to request at once. */
  const receivePage = async (stopped: AbortSignal, begun: Rebuild | null): Promise<SyncStatus | 'more' | Rebuild> => {
    // Stopped while another tab had its turn.
    if (stopped.aborted) return 'waiting'
    const attempt = new AbortController()
    const giveUp = () => attempt.abort()
    stopped.addEventListener('abort', giveUp)
    /** What to blame if the current step fails or never ends. */
    let blame: SyncStatus = 'storage'
    /** Until the server says something about what it is sent. */
    let unheard = false

    const receive = async () => {
      const { cursor: saved } = await store.syncState()
      const fromZero = { replaces: saved, page: { entries: [], cursor: 0, more: true } }
      // One that was interrupted starts over, even if the server has come to know the old cursor again: its log may have grown
      // past it, and what it has lost would never be sent again.
      const rebuild: Rebuild | null = begun ?? ((await store.doubtsServer()) ? fromZero : null)
      const cursor = rebuild ? rebuild.page.cursor : saved
      const identity = await store.identify()
      const operations = await blocks.next(reading)
      reading = false
      const [first] = operations
      blame = 'offline'
      unheard = true
      const askedAt = clock.now()
      void clock.sleep(SLOW, attempt.signal).then(() => {
        if (!attempt.signal.aborted && blame === 'offline') slow.value = true
      })
      const { status, data } = await send({ cursor, types: OPERATION_TYPES, ...(identity && { seat: identity }), ...(first && { role: senderOf(first), operations }) }, attempt.signal)
      const answeredAt = clock.now()
      // Only a prompt answer ends it: with a slow network it would go on and off at each attempt.
      if (answeredAt - askedAt < SLOW) slow.value = false
      const forbidden = status === 403 && isOurRefusal(data)
      if (NOT_LOOKED_AT.includes(status) || forbidden) unheard = false
      if (status === 401 || forbidden) return 'signed-out'
      // The server's log is not the one this cursor comes from. What is on the device stays until the new data is here.
      if (status === 409 && !rebuild) {
        blame = 'storage'
        await store.doubtServer()
        return fromZero
      }
      if (status !== 200) return 'failing'
      const answers = readAnswers(data, operations)
      const types = readTypes(data)
      if (answers) {
        unheard = false
        if (operations.length > 0) {
          blame = 'storage'
          await store.settle(answers.accepted, answers.refused, types)
        }
        blocks.answered(answers.unsaved)
      }
      const page = readSyncPage(data, cursor)
      if (!page) return 'invalid'
      reading = page.more
      if (attempt.signal.aborted) return blame
      const seen = readSeen(data)
      operator.value = followContact(operator.value, seen.operator, answeredAt)
      cashier.value = followContact(cashier.value, seen.cashier, answeredAt)
      // What was sent is already in the log of this page. While everything is received again it is not known what the server has lost.
      reach.value = { mine: page.more || rebuild ? null : page.cursor, theirs: readTheirCursor(data) }
      awaited.value = readAwaited(data, answeredAt)
      const seat = readSeat(data)
      const seated = seat === null || seat.active
      // The server may have lost the seats: then there is nobody to take the place of, and asking for that of the old rival would never work.
      if (!seat) rival.value = null
      if (seat && seat.role === identity?.role) {
        // Before the page: a device that was replaced must not tell that the operator has received what is in it.
        blame = 'storage'
        await store.hearSeat(seat, answeredAt)
        rival.value = seat.active
          ? null
          : { generation: seat.generation, since: answeredAt - seat.since_ago, contact: followContact(rival.value?.contact ?? { state: 'unknown' }, seat.seen_ago, answeredAt), queued: seat.queued }
      }
      if (rebuild) {
        const whole = { ...page, entries: [...rebuild.page.entries, ...page.entries] }
        if (page.more) return { ...rebuild, page: whole }
        blame = 'storage'
        if (!(await store.rebuild(rebuild.replaces, whole, clock.now(), seated))) return 'failing'
      } else {
        blame = 'storage'
        await store.applyPage(cursor, page, clock.now(), seated)
      }
      if (types.length > 0) await store.retryUnknown(types)
      if (page.more || (await blocks.hasMore())) return 'more'
      // What the server could not save is still here.
      return blocks.isHolding() ? 'failing' : 'online'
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
      if (unheard && !stopped.aborted) blocks.failed()
    }
  }

  const run = async (stopped: AbortSignal) => {
    let failures = 0
    let rebuild: Rebuild | null = null
    while (!stopped.aborted) {
      again = false
      const current: Rebuild | null = rebuild
      const outcome = await exclusive(() => receivePage(stopped, current)).catch((error: unknown): SyncStatus => {
        console.error('Turn between tabs not available', error)
        return 'failing'
      })
      if (stopped.aborted) return
      if (outcome === 'more') {
        rebuild = null
        continue
      }
      if (typeof outcome === 'object') {
        rebuild = outcome
        if (status.value === 'online') status.value = 'waiting'
        continue
      }
      // Interrupted, it starts over at the next attempt.
      rebuild = null

      status.value = outcome
      failures = outcome === 'online' ? 0 : failures + 1
      if (again) continue
      const nap = new AbortController()
      const endNap = () => nap.abort()
      wake = endNap
      stopped.addEventListener('abort', endNap)
      await clock.sleep(Math.min(INTERVAL * 2 ** Math.max(failures - 1, 0), MAX_INTERVAL), nap.signal)
      stopped.removeEventListener('abort', endNap)
    }
  }

  return {
    status: readonly(status),
    operator: readonly(operator),
    cashier: readonly(cashier),
    reach: readonly(reach),
    rival: readonly(rival),
    awaited: readonly(awaited),
    slow: readonly(slow),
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
      slow.value = false
    },
    now() {
      again = true
      wake()
    },
  }
}
