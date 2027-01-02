import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { effectScope, nextTick, shallowRef, type EffectScope } from 'vue'
import type { Contact } from './contact'
import type { Delivery, TrackedOrder } from './delivery'
import { useQrOffers } from './qr-offers'
import type { Reach } from './passing'
import type { SyncStatus } from './sync'

let scope: EffectScope
beforeEach(() => {
  vi.useFakeTimers()
  scope = effectScope()
})
afterEach(() => {
  scope.stop()
  vi.useRealTimers()
})

const order = (number: number, delivery: Delivery = 'server', more: Partial<Omit<TrackedOrder, 'cancellation'>> & { cancellation?: object } = {}) =>
  ({ id: String(number), number, delivery, status: 'new', cancellation: null, cancelDelivery: null, cancelToPass: false, qrShown: false, confirmedAt: 0, ...more }) as TrackedOrder
const here: Contact = { state: 'here', seenAt: 0, ago: 0 }

function open(...list: TrackedOrder[]) {
  const orders = shallowRef<TrackedOrder[] | undefined>(list)
  const status = shallowRef<SyncStatus>('online')
  const operator = shallowRef<Contact>(here)
  const reach = shallowRef<Reach>({ mine: null, theirs: null })
  const passed: string[][] = []
  const offers = scope.run(() => useQrOffers({ orders, status, operator, reach, pass: (ids) => passed.push(ids) }))!
  return { orders, status, operator, reach, passed, offered: () => offers.waiting.value.map(({ number }) => number), toShow: () => offers.toShow.value.map(({ number }) => number) }
}

test('an order not received within 15 seconds is offered, whatever the clock says', async () => {
  const { orders, offered } = open(order(1))
  await vi.advanceTimersByTimeAsync(5000)
  orders.value = [order(1), order(2)]
  // Somebody puts the clock right.
  vi.setSystemTime(Date.now() + 86_400_000)
  await vi.advanceTimersByTimeAsync(9999)
  expect(offered()).toEqual([])
  await vi.advanceTimersByTimeAsync(1)
  expect(offered()).toEqual([1])
  await vi.advanceTimersByTimeAsync(5000)
  expect(offered()).toEqual([1, 2])
})

test.each<SyncStatus>(['offline', 'failing', 'invalid', 'signed-out', 'storage'])('at once if the sync is %s', async (now) => {
  const { orders, status, offered } = open()
  status.value = now
  orders.value = [order(1, 'queued')]
  await nextTick()
  expect(offered()).toEqual([1])
})

test.each<Contact>([{ state: 'never' }, { state: 'away', seenAt: 0, ago: 20_000 }])('at once if the operator is known to be away: %o', async (contact) => {
  const { operator, offered } = open(order(1))
  operator.value = contact
  await nextTick()
  expect(offered()).toEqual([1])
})

test('at once if the server has refused it', () => {
  expect(open(order(1, 'refused'), order(2, 'queued')).offered()).toEqual([1])
})

test('while nobody knows yet it waits as always', async () => {
  const { status, operator, offered } = open(order(1))
  for (const contact of [{ state: 'unknown' }, { state: 'unsteady', seenAt: 0, ago: 0 }] as Contact[]) {
    operator.value = contact
    await nextTick()
    expect(offered()).toEqual([])
  }
  status.value = 'waiting'
  await nextTick()
  expect(offered()).toEqual([])
})

test('with a network that comes and goes the offer stays, until the operator has the order', async () => {
  const { orders, status, offered } = open(order(1), order(2))
  for (const now of ['offline', 'online', 'waiting', 'offline', 'online'] as const) {
    status.value = now
    await nextTick()
    expect(offered()).toEqual([1, 2])
  }
  orders.value = [order(1, 'received'), order(2)]
  await nextTick()
  expect(offered()).toEqual([2])
})

test('only what is still to be prepared is offered, and what has been shown is set apart without being hidden', () => {
  const { status, offered, toShow } = open()
  status.value = 'offline'
  const list = open(
    order(1, 'received'), order(2, 'refused', { status: 'delivered' }), order(3, 'refused', { cancellation: {} }), order(4, 'refused', { qrShown: true }), order(5, 'refused'),
  )
  expect(offered()).toEqual([])
  expect([toShow(), list.offered(), list.toShow()]).toEqual([[], [4, 5], [5]])
})

const cancelled = (number: number, cancelDelivery: 'queued' | 'refused' | 'server', more: object = {}) =>
  order(number, 'received', { cancellation: {}, cancelDelivery, cancelToPass: true, ...more })

test('cancellations come before the orders, as soon as the network is missing, until the operator has them or has delivered', async () => {
  const { orders, status, offered, toShow } = open()
  status.value = 'offline'
  orders.value = [order(1, 'queued'), cancelled(2, 'queued'), cancelled(3, 'server', { qrShown: true }), cancelled(4, 'queued', { status: 'delivered' }), cancelled(5, 'server', { cancelToPass: false }), cancelled(6, 'queued', { delivery: 'queued' })]
  await nextTick()
  expect(offered()).toEqual([2, 3, 6, 1])
  expect(toShow()).toEqual([2, 6, 1])
})

test('a cancellation is offered at once if refused, and otherwise only if the operator does not get it from the server', async () => {
  const { orders, operator, reach, offered, passed } = open()
  orders.value = [cancelled(1, 'refused'), cancelled(2, 'server'), cancelled(3, 'queued')]
  const answer = async (ms: number, theirs: number, ago = 1000) => {
    await vi.advanceTimersByTimeAsync(ms)
    operator.value = { state: 'here', seenAt: 0, ago }
    reach.value = { mine: 7, theirs }
    await nextTick()
  }
  await answer(0, 6)
  expect(offered()).toEqual([1])
  // They ask, but the answers are lost.
  await answer(3000, 6)
  await answer(3000, 6)
  await answer(3000, 6)
  expect(passed).toEqual([])
  await answer(3000, 7)
  // Only what was there to be asked for.
  expect(passed).toEqual([['2']])
  orders.value = [cancelled(1, 'refused'), cancelled(2, 'server', { cancelToPass: false }), cancelled(3, 'queued')]
  await answer(20_000, 7, 30_000)
  expect(offered()).toEqual([1, 3])
  expect(passed).toHaveLength(1)
})
