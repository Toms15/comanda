import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { ref, shallowRef } from 'vue'
import { keepOnDuty } from './on-duty'
import type { Session } from './session'
import type { Sound, SoundState } from './sound'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function open(state: SoundState) {
  const page = Object.assign(new EventTarget(), { hidden: false })
  vi.stubGlobal('document', page)
  const sound = { state: shallowRef(state), check: vi.fn(async () => {}), stop: vi.fn() }
  const screenLock = { state: ref('on'), want: vi.fn(), retry: vi.fn() }
  const user = ref({ role: 'operator' })
  keepOnDuty(sound as unknown as Sound, screenLock as never, { user } as unknown as Session)
  const hide = (hidden: boolean) => {
    page.hidden = hidden
    page.dispatchEvent(new Event('visibilitychange'))
  }
  return { sound, screenLock, user, hide }
}

test('a sound that should work is checked every now and then, but not while the app is hidden', () => {
  const { sound, hide } = open('on')
  vi.advanceTimersByTime(30_000)
  expect(sound.check.mock.calls.length).toBeGreaterThanOrEqual(2)
  hide(true)
  sound.check.mockClear()
  vi.advanceTimersByTime(60_000)
  expect(sound.check).not.toHaveBeenCalled()
})

test.each(['off', 'starting', 'stopped'] as const)('a sound that is %s is left alone', (state) => {
  const { sound } = open(state)
  vi.advanceTimersByTime(60_000)
  expect(sound.check).not.toHaveBeenCalled()
})

test('back in the foreground both are asked again at once', () => {
  const { sound, screenLock, hide } = open('on')
  hide(true)
  expect(screenLock.retry).not.toHaveBeenCalled()
  hide(false)
  expect(sound.check).toHaveBeenCalledOnce()
  expect(screenLock.retry).toHaveBeenCalledWith(false)
})
