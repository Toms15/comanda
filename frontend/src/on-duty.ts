import { onScopeDispose, readonly, ref, watch, type Ref } from 'vue'
import { useScreenLock } from './injection'
import type { Session } from './session'
import type { ScreenLock } from './screen-lock'
import type { Sound } from './sound'

/** Between one order and the next nothing else would tell that the sound has got stuck. */
const SOUND_CHECK_MS = 10_000

/**
 * What the system takes away while the app is hidden is asked again when it comes back, and then at every tap: Safari often
 * gives it back only within one, and whoever is working taps all the time.
 */
export function keepOnDuty(sound: Sound, screenLock: ScreenLock, session: Session) {
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return
    void sound.check()
    screenLock.retry(false)
  })
  document.addEventListener(
    'click',
    () => {
      if (sound.state.value === 'stopped') void sound.check()
      screenLock.retry(true)
    },
    { capture: true },
  )
  // Reads its clock twice: nothing is heard.
  setInterval(() => {
    if (!document.hidden && sound.state.value === 'on') void sound.check()
  }, SOUND_CHECK_MS)
  watch(
    () => session.user.value?.role,
    (role) => {
      if (role !== 'operator') sound.stop()
    },
  )
}

/** Keeps the screen on while this area is open and has work to do. Undefined: not known yet. */
export function useScreenOn(working: () => boolean | undefined) {
  const screenLock = useScreenLock()
  watch(
    working,
    (now) => {
      if (now !== undefined) screenLock.want(now)
    },
    { immediate: true },
  )
  onScopeDispose(() => screenLock.want(false))
}

/** Whether the app is on the screen. */
export function useVisible(): Readonly<Ref<boolean>> {
  const visible = ref(!document.hidden)
  const update = () => (visible.value = !document.hidden)
  document.addEventListener('visibilitychange', update)
  onScopeDispose(() => document.removeEventListener('visibilitychange', update))
  return readonly(visible)
}
