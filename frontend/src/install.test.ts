import { expect, test } from 'vitest'
import { shouldGuideInstall, skipInstallGuide } from './install'

function fakeStorage() {
  const items = new Map<string, string>()
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
  }
}

test.each([
  ['Safari on iPhone', { standalone: false, maxTouchPoints: 5 }, true],
  ['Safari on iPad, which reports itself as a Mac', { standalone: false, maxTouchPoints: 5, platform: 'MacIntel' }, true],
  ['the app opened from the Home screen', { standalone: true, maxTouchPoints: 5 }, false],
  ['Safari on a Mac', { standalone: false, maxTouchPoints: 0 }, false],
  ['a browser without the iOS Home screen', { maxTouchPoints: 5 }, false],
])('the install guide in %s: %#', (_case, device, expected) => {
  expect(shouldGuideInstall(device, fakeStorage())).toBe(expected)
})

test('the install guide does not come back after choosing the browser', () => {
  const storage = fakeStorage()
  const iPhone = { standalone: false, maxTouchPoints: 5 }
  expect(shouldGuideInstall(iPhone, storage)).toBe(true)
  skipInstallGuide(storage)
  expect(shouldGuideInstall(iPhone, storage)).toBe(false)
})
