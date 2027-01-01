import { afterEach, beforeEach, expect, test, vi } from 'vitest'

const HOUR = 3_600_000
const START = Date.UTC(2026, 7, 14, 16)
let saved: Map<string, string>

beforeEach(() => {
  vi.useFakeTimers({ now: START })
  saved = new Map()
  vi.stubGlobal('localStorage', { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => saved.set(key, value) })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

/** As when the app is opened again. */
async function open() {
  vi.resetModules()
  return import('./auto-lock')
}

test('having changed the settings counts for the whole evening, even after a restart, and not for the next one', async () => {
  const { isAutoLockOff, rememberAutoLockOff } = await open()
  expect(isAutoLockOff(START)).toBe(false)
  rememberAutoLockOff()
  // The time on the screen may be a little behind.
  for (const { isAutoLockOff: isOff } of [{ isAutoLockOff }, await open()]) {
    expect([START - 15_000, START, START + 10 * HOUR].map(isOff)).toEqual([true, true, true])
    expect([START + 24 * HOUR - 600_000, START + 7 * 24 * HOUR].map(isOff)).toEqual([false, false])
  }
})

test('what an older version saved without a time no longer counts', async () => {
  saved.set('comanda.auto-lock-off', 'true')
  const { isAutoLockOff } = await open()
  expect(isAutoLockOff(START)).toBe(false)
})
