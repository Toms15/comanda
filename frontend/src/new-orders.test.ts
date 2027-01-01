import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { effectScope, ref, shallowRef } from 'vue'
import type { Order } from './merge'
import { useNewOrders } from './new-orders'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms)

/** Windows of the same device: they share the orders, and only one of them is told about each. */
function openWindows(...inService: boolean[]) {
  const orders = shallowRef<Order[]>([])
  const tell = async () => {
    const untold = orders.value.filter(({ arrival }) => arrival === 'untold').map(({ id }) => id)
    if (untold.length > 0) orders.value = orders.value.map((order) => ({ ...order, arrival: order.arrival && 'told' }))
    return untold
  }
  const windows = inService.map((heard) => {
    const visible = ref(true)
    const play = vi.fn(async () => true)
    const scope = effectScope()
    const { shown } = scope.run(() => useNewOrders({ orders, visible, tell, play, inService: () => heard }))!
    return { visible, play, scope, shown: () => shown.value.length }
  })
  const arrive = (id: string) => (orders.value = [...orders.value, { id, status: 'new', cancellation: null, arrival: 'untold' } as Order])
  return { windows, arrive, signals: () => windows.map(({ play }) => play.mock.calls.length) }
}

test('with the service on, a new order is signalled at once', async () => {
  const { arrive, signals, windows } = openWindows(true)
  arrive('a')
  await pass(0)
  expect(signals()).toEqual([1])
  expect(windows[0]!.shown()).toBe(1)
})

test.each([[[false, true]], [[true, false]]])('of many windows, the one with the service on signals: %j', async (inService) => {
  const { arrive, signals } = openWindows(...inService)
  for (const id of ['a', 'b', 'c']) {
    arrive(id)
    await pass(3000)
  }
  expect(signals()).toEqual(inService.map((on) => (on ? 3 : 0)))
})

test('with the service on nowhere, or everywhere, only one signals', async () => {
  for (const inService of [[false, false], [true, true]]) {
    const { arrive, signals } = openWindows(...inService)
    arrive('a')
    await pass(3000)
    expect(signals().reduce((sum, count) => sum + count)).toBe(1)
  }
})

test('with the service on, an order that arrives while the app is hidden waits too', async () => {
  const { arrive, signals, windows } = openWindows(true)
  windows[0]!.visible.value = false
  arrive('a')
  await pass(3000)
  expect(signals()).toEqual([0])
  windows[0]!.visible.value = true
  await pass(0)
  expect(signals()).toEqual([1])
})

test('while the app is hidden it waits, also if it is hidden just after the order', async () => {
  const { arrive, signals, windows } = openWindows(false)
  const { visible } = windows[0]!
  visible.value = false
  arrive('a')
  await pass(3000)
  expect(signals()).toEqual([0])
  visible.value = true
  await pass(3000)
  expect(signals()).toEqual([1])

  arrive('b')
  await pass(100)
  visible.value = false
  await pass(3000)
  expect(signals()).toEqual([1])
  visible.value = true
  await pass(3000)
  expect(signals()).toEqual([2])
})

test('a screen that is closed in the meantime leaves the order to the next one', async () => {
  const { arrive, signals, windows } = openWindows(false, false)
  windows[1]!.visible.value = false
  arrive('a')
  await pass(100)
  windows[0]!.scope.stop()
  await pass(3000)
  windows[1]!.visible.value = true
  await pass(3000)
  expect(signals()).toEqual([0, 1])
})
