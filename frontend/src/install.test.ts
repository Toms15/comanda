import { expect, test } from 'vitest'
import { shouldGuideInstall } from './install'

test.each([
  ['Safari on iPhone', { standalone: false, maxTouchPoints: 5 }, true],
  ['Safari on iPad, which reports itself as a Mac', { standalone: false, maxTouchPoints: 5, platform: 'MacIntel' }, true],
  ['the app opened from the Home screen', { standalone: true, maxTouchPoints: 5 }, false],
  ['Safari on a Mac', { standalone: false, maxTouchPoints: 0 }, false],
  ['a browser without the iOS Home screen', { maxTouchPoints: 5 }, false],
])('the install guide in %s: %#', (_case, device, expected) => {
  expect(shouldGuideInstall(device)).toBe(expected)
})
