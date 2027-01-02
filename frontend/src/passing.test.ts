import { expect, test } from 'vitest'
import { createPassing } from './passing'

/** At each answer, `after` milliseconds from the one before. */
function open() {
  let now = 1000
  const follow = createPassing(() => now)
  return (after: number, onServer: string[], ago: number | null) => {
    now += after
    return follow(onServer, ago)
  }
}

test.each([[1001, []], [1000, ['a']]])('the other device has something only if it has asked for news well after it was on the server: %i ms before', (ago, passed) => {
  const answer = open()
  expect(answer(0, ['a'], 0)).toEqual([])
  expect(answer(3000, ['a', 'b'], 0)).toEqual([])
  expect(answer(3000, ['a', 'b'], 0)).toEqual([])
  expect(answer(3000, ['a', 'b'], ago)).toEqual(passed)
  expect(answer(3000, ['a', 'b'], 0)).toEqual(['a', 'b'])
})

test('an answer that took long to arrive does not make the other device more recent', () => {
  const answer = open()
  answer(0, ['a'], 0)
  expect(answer(9000, ['a'], 0)).toEqual([])
})

test('however long ago it was sent, it is not there for a device away since before, or never seen', () => {
  const answer = open()
  answer(0, ['a'], 20_000)
  answer(600_000, ['a'], 620_000)
  expect(answer(3000, ['a'], 623_000)).toEqual([])
  expect(answer(3000, ['a'], null)).toEqual([])
  expect(answer(3000, ['a'], 1000)).toEqual(['a'])
})

test('what the server may have lost starts again', () => {
  const answer = open()
  answer(0, ['a'], 0)
  answer(10_000, [], 0)
  expect(answer(3000, ['a'], 0)).toEqual([])
  expect(answer(3000, ['a'], 0)).toEqual([])
})
