import { expect, test } from 'vitest'
import { createSteady, OWN_MOVE_MS, slidUnder, SURPRISE_MS } from './steady'

function finger() {
  let now = 0
  const steady = createSteady(() => now)
  const tapAt = (time: number, id = 'b') => {
    now = time
    steady.touched(id)
    return steady.ready(id, true)
  }
  return { steady, tapAt, wait: (time: number) => (now = time) }
}

test('an order that has come under the finger cannot be pressed until the finger has stopped', () => {
  const { steady, tapAt } = finger()
  expect(tapAt(10)).toBe(true)
  steady.slid(['b'], OWN_MOVE_MS)
  expect([150, 300, 450, 600].map((time) => tapAt(time))).toEqual([false, false, false, false])
  expect(tapAt(851)).toBe(true)
})

test('the other orders can be pressed all the time, and do not make the wait longer', () => {
  const { steady, tapAt } = finger()
  steady.slid(['b'], OWN_MOVE_MS)
  expect([100, 200, 340].map((time) => tapAt(time, 'c'))).toEqual([true, true, true])
  expect(tapAt(351)).toBe(true)
})

test('what moves by itself needs longer to be noticed', () => {
  const { steady, tapAt, wait } = finger()
  steady.slid(['b'], SURPRISE_MS)
  wait(100)
  // A shorter block does not end a longer one.
  steady.slid(['b'], OWN_MOVE_MS)
  expect(tapAt(599)).toBe(false)
  expect(tapAt(850)).toBe(true)
})

test('a finger that was too early does not count, even if it is lifted later', () => {
  const { steady, tapAt, wait } = finger()
  steady.slid(['b'], OWN_MOVE_MS)
  tapAt(300)
  wait(2000)
  expect(steady.ready('b', true)).toBe(false)
  expect(steady.ready('b', false)).toBe(true)
})

test('what counts is when the finger touched, even if the device is slow to notice', () => {
  const { steady, wait } = finger()
  steady.slid(['b'], OWN_MOVE_MS)
  wait(900)
  steady.touched('b', 300)
  expect(steady.ready('b', true)).toBe(false)
  steady.touched('b', 890)
  expect(steady.ready('b', true)).toBe(true)
})

test('it says what is blocked, and for how long', () => {
  const { steady, wait } = finger()
  steady.slid(['a'], 100)
  steady.slid(['b'], 300)
  expect(steady.blocked()).toEqual({ ids: new Set(['a', 'b']), next: 100 })
  wait(100)
  expect(steady.blocked()).toEqual({ ids: new Set(['b']), next: 200 })
  wait(300)
  expect(steady.blocked().ids.size).toBe(0)
})

test('only the orders that are now where another one was have slid under the finger', () => {
  const at = (top: number, height = 90, left = 0) => ({ left, right: left + 100, top, bottom: top + height })
  const before = new Map([['a', at(0)], ['b', at(100)], ['c', at(200)], ['other', at(0, 90, 200)]])
  // The first one has gone to the free place of another list.
  expect(slidUnder(before, new Map([['b', at(0)], ['c', at(100)], ['other', at(0, 90, 200)], ['a', at(100, 90, 200)]]))).toEqual(['b', 'c'])
  // The last one has gone, and one is added at the end.
  expect(slidUnder(before, new Map([['a', at(0)], ['b', at(100)], ['other', at(0, 90, 200)], ['d', at(300)]]))).toEqual([])
  // A list scrolled to its end moves down when it gets shorter.
  expect(slidUnder(before, new Map([['a', at(100)], ['b', at(200)]]))).toEqual(['a', 'b'])
  // A few pixels, less than the space between two orders: under the finger there is still the same one.
  expect(slidUnder(before, new Map([['a', at(5)], ['b', at(105)]]))).toEqual([])
})
