import { readonly, shallowRef, type Ref } from 'vue'

export type ScreenLockState =
  /** The screen may go off: nobody is working. */
  | 'off'
  /** Not held yet, or no longer: the next tap will tell. */
  | 'waiting'
  | 'on'
  /** The device does not allow it, for example because of its low power mode, or no longer does. */
  | 'refused'
  /** This browser does not have it. */
  | 'missing'

export type ScreenLock = {
  /** What the browser says. Before iPadOS 18.4 the installed app may be told `on`, and the screen go off all the same. */
  state: Readonly<Ref<ScreenLockState>>
  want: (wanted: boolean) => void
  /** Asks again, if it is wanted and not held. */
  retry: (withinTap: boolean) => void
}

type Options = { request: (() => Promise<WakeLockSentinel>) | null; isVisible: () => boolean }

const AGAIN_MS = 1000

/** Keeps the screen on while it is wanted. The system takes it away whenever the app is hidden, or the battery is low. */
export function createScreenLock({ request, isVisible }: Options): ScreenLock {
  const state = shallowRef<ScreenLockState>('off')
  let wanted = false
  let held: WakeLockSentinel | null = null
  let allowed = false

  const retry = (withinTap: boolean) => {
    if (!request || !wanted || held || !isVisible()) return
    void ask(request, withinTap)
  }

  // Requests can overlap: one without a tap may be refused while the next, within one, is allowed.
  const ask = async (request: () => Promise<WakeLockSentinel>, withinTap: boolean) => {
    try {
      const sentinel = await request()
      allowed = true
      if (!wanted || held) return void sentinel.release().catch(() => {})
      held = sentinel
      state.value = 'on'
      const lose = () => {
        if (held !== sentinel) return
        held = null
        if (!wanted) return
        state.value = 'waiting'
        setTimeout(() => retry(false), AGAIN_MS)
      }
      if (sentinel.released) lose()
      else sentinel.addEventListener('release', lose)
    } catch {
      // WebKit refuses whatever does not come from a tap, until it has allowed it once. Hidden in the meantime, it says nothing either.
      if ((withinTap || allowed) && wanted && !held && isVisible()) state.value = 'refused'
    }
  }

  return {
    state: readonly(state),
    want(now) {
      if (now === wanted) return
      wanted = now
      if (now) {
        state.value = request ? 'waiting' : 'missing'
        retry(false)
      } else {
        state.value = 'off'
        const sentinel = held
        held = null
        void sentinel?.release().catch(() => {})
      }
    },
    retry,
  }
}

export const deviceScreenLock = () =>
  createScreenLock({
    request: 'wakeLock' in navigator ? () => navigator.wakeLock.request('screen') : null,
    isVisible: () => document.visibilityState === 'visible',
  })
