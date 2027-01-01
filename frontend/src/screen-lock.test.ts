import { describe, expect, test, vi } from 'vitest'
import { createScreenLock } from './screen-lock'

class FakeSentinel extends EventTarget {
  released = false
  release = vi.fn(async () => this.lose())
  /** As the system does too. */
  lose() {
    if (this.released) return
    this.released = true
    this.dispatchEvent(new Event('release'))
  }
}

/** As WebKit: until it has allowed it once, it does so only within a tap. */
function openDevice({ needsTap = false, refuses = false } = {}) {
  const device = { needsTap, refuses, visible: true, tapping: false }
  const given: FakeSentinel[] = []
  let answer: Promise<void> = Promise.resolve()
  const request = vi.fn(async () => {
    const allowed = !device.refuses && device.visible && (!device.needsTap || device.tapping)
    if (allowed) device.needsTap = false
    await answer
    if (!allowed) throw new DOMException('Permission was denied', 'NotAllowedError')
    const sentinel = new FakeSentinel()
    given.push(sentinel)
    return sentinel as unknown as WakeLockSentinel
  })
  const lock = createScreenLock({ request, isVisible: () => device.visible })
  const tap = () => {
    device.tapping = true
    lock.retry(true)
    device.tapping = false
  }
  return { lock, request, device, given, tap, held: () => given.filter(({ released }) => !released).length, wait: (until: Promise<void>) => (answer = until) }
}
const settle = () => new Promise((resolve) => setTimeout(resolve))

describe('keeping the screen on', () => {
  test('only while it is wanted', async () => {
    const { lock, request, held } = openDevice()
    lock.retry(true)
    expect(request).not.toHaveBeenCalled()
    expect(lock.state.value).toBe('off')
    lock.want(true)
    await settle()
    expect(lock.state.value).toBe('on')
    lock.want(false)
    await settle()
    expect(lock.state.value).toBe('off')
    expect(held()).toBe(0)
  })

  test('where a tap is needed, the first one anywhere is enough, and nobody is alarmed before', async () => {
    const { lock, tap } = openDevice({ needsTap: true })
    lock.want(true)
    await settle()
    expect(lock.state.value).toBe('waiting')
    tap()
    await settle()
    expect(lock.state.value).toBe('on')
  })

  test('back in the foreground it is asked again', async () => {
    const { lock, device, given, held } = openDevice()
    lock.want(true)
    await settle()
    device.visible = false
    given[0]!.lose()
    expect(lock.state.value).toBe('waiting')
    lock.retry(false)
    device.visible = true
    lock.retry(false)
    await settle()
    expect(lock.state.value).toBe('on')
    expect(held()).toBe(1)
  })

  test('refused within a tap it says so, and goes on trying', async () => {
    const { lock, device, tap } = openDevice({ refuses: true })
    lock.want(true)
    tap()
    await settle()
    expect(lock.state.value).toBe('refused')
    lock.retry(false)
    await settle()
    expect(lock.state.value).toBe('refused')
    device.refuses = false
    tap()
    await settle()
    expect(lock.state.value).toBe('on')
  })

  test('where it does not exist it says so, only once it is needed', async () => {
    const lock = createScreenLock({ request: null, isVisible: () => true })
    expect(lock.state.value).toBe('off')
    lock.want(true)
    expect(lock.state.value).toBe('missing')
    lock.retry(true)
    expect(lock.state.value).toBe('missing')
    lock.want(false)
    expect(lock.state.value).toBe('off')
  })

  test('an answer that comes once it is no longer wanted is given back', async () => {
    const { lock, held, given, wait } = openDevice()
    let go = () => {}
    wait(new Promise((resolve) => (go = resolve)))
    lock.want(true)
    lock.want(false)
    go()
    await settle()
    expect(given).toHaveLength(1)
    expect(held()).toBe(0)
    expect(lock.state.value).toBe('off')
  })

  test('with many requests together only one is kept, and it can still be given back', async () => {
    const { lock, held, tap } = openDevice()
    lock.want(true)
    tap()
    tap()
    await settle()
    expect(held()).toBe(1)
    expect(lock.state.value).toBe('on')
    lock.want(false)
    await settle()
    expect(held()).toBe(0)
  })

  test('taken away by the system while in use, it is asked again shortly after', async () => {
    vi.useFakeTimers()
    const { lock, given, held } = openDevice()
    lock.want(true)
    await vi.advanceTimersByTimeAsync(0)
    given[0]!.lose()
    expect(lock.state.value).toBe('waiting')
    await vi.advanceTimersByTimeAsync(1500)
    expect(lock.state.value).toBe('on')
    expect(held()).toBe(1)
    vi.useRealTimers()
  })
})
