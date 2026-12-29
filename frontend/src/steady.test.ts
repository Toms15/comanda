import { expect, test } from 'vitest'
import { createSteady, hasMoved } from './steady'

test('after something has moved, nothing can be pressed until the finger has stopped', () => {
  let now = 0
  const steady = createSteady(() => now)
  const tapAt = (time: number) => {
    now = time
    steady.touched()
    return steady.ready()
  }
  expect(tapAt(10)).toBe(true)
  steady.moved()
  expect([200, 500, 800].map(tapAt)).toEqual([false, false, false])
  expect(tapAt(1201)).toBe(true)

  // Whoever works fast, but on purpose, does not have to wait more than that.
  steady.moved()
  expect(tapAt(1802)).toBe(true)
})

test('only what changes place counts, not what is added at the end', () => {
  expect(hasMoved([], ['a'])).toBe(false)
  expect(hasMoved(['a', 'b'], ['a', 'b', 'c'])).toBe(false)
  expect(hasMoved(['a', 'b'], ['b'])).toBe(true)
  expect(hasMoved(['a', 'c'], ['a', 'b', 'c'])).toBe(true)
  expect(hasMoved(['a', 'b'], ['a'])).toBe(true)
})
