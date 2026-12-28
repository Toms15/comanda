import { encode } from 'uqr'
import { expect, test } from 'vitest'
import { recognizeTrialOrder, trialOrder, TRIAL_SIZES } from './trial-order'

const bytes = (text: string) => new TextEncoder().encode(text).length

test('a trial order holds what the spec puts in an order QR', () => {
  const order = JSON.parse(trialOrder(8))
  expect(order.note).toHaveLength(140)
  expect(order.lines).toHaveLength(8)
  const ids = [order.operation, order.order, order.evening, order.device, ...order.lines.map((line: { id: string }) => line.id)]
  expect(new Set(ids).size).toBe(12)
  for (const id of ids) expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  expect(order).toMatchObject({ number: expect.any(Number), customer: expect.any(String), at: expect.any(String) })
  for (const line of order.lines) {
    expect(line).toMatchObject({ name: expect.any(String), quantity: expect.any(Number) })
    expect(line.price).toSatisfy(Number.isInteger)
  }
})

test('every size is larger than the one before and fits in a QR with error correction M', () => {
  const sizes = TRIAL_SIZES.map((products) => bytes(trialOrder(products)))
  expect(sizes).toEqual([...sizes].sort((a, b) => a - b))
  expect(new Set(sizes).size).toBe(sizes.length)
  for (const products of TRIAL_SIZES) {
    expect(() => encode(trialOrder(products), { ecc: 'M', boostEcc: false })).not.toThrow()
  }
})

test('the reader recognizes a trial order only if it is identical', () => {
  expect(recognizeTrialOrder(trialOrder(12))).toBe(12)
  expect(recognizeTrialOrder(trialOrder(12).replace('à', 'a'))).toBeNull()
  expect(recognizeTrialOrder('https://example.com')).toBeNull()
})
