import type { Page } from '@playwright/test'

type Options = {
  /** As on a browser without it, or on a device that refuses it. */
  wakeLock?: 'missing' | 'refused'
}

/** The sound and the screen of a device that exists only in the test: nothing is heard, and everything is counted. */
export const fakeDevice = (page: Page, { wakeLock }: Options = {}) =>
  page.addInitScript((wakeLock) => {
    const device = { signals: 0, held: 0, audio: null as EventTarget | null, blocked: false }
    Object.assign(window, { device })

    class FakeAudioContext extends EventTarget {
      state = 'suspended'
      destination = {}
      elapsed = 0
      since = 0
      constructor() {
        super()
        device.audio = this
      }
      get currentTime() {
        return this.elapsed + (this.state === 'running' ? (performance.now() - this.since) / 1000 : 0)
      }
      change(state: string) {
        this.elapsed = this.currentTime
        this.since = performance.now()
        this.state = state
        this.dispatchEvent(new Event('statechange'))
      }
      async resume() {
        if (!device.blocked && this.state !== 'running') this.change('running')
      }
      async suspend() {
        this.change('suspended')
      }
      async close() {}
      async decodeAudioData(data: ArrayBuffer) {
        if (data.byteLength < 1000) throw new Error('Not a sound')
        return { duration: 0.2 }
      }
      createBufferSource() {
        const source = Object.assign(new EventTarget(), {
          connect: () => {},
          stop: () => {},
          start: () => {
            device.signals++
            // Without the sound, its time stands still.
            setTimeout(() => this.state === 'running' && source.dispatchEvent(new Event('ended')), 200)
          },
        })
        return source
      }
    }
    Object.assign(window, { AudioContext: FakeAudioContext })

    const request = async () => {
      if (wakeLock === 'refused' || document.hidden) throw new DOMException('No', 'NotAllowedError')
      device.held++
      const sentinel = Object.assign(new EventTarget(), {
        released: false,
        async release() {
          if (sentinel.released) return
          sentinel.released = true
          device.held--
          sentinel.dispatchEvent(new Event('release'))
        },
      })
      // As the system does.
      document.addEventListener('visibilitychange', () => document.hidden && sentinel.release())
      return sentinel
    }
    if (wakeLock === 'missing') delete (Navigator.prototype as { wakeLock?: unknown }).wakeLock
    else Object.defineProperty(navigator, 'wakeLock', { value: { request } })
  }, wakeLock)

type Device = { signals: number; held: number; blocked: boolean; audio: EventTarget & { change: (state: string) => void } }
const read = <T>(page: Page, what: 'signals' | 'held') => page.evaluate((what) => (window as unknown as { device: Device }).device[what] as T, what)
/** How many times it has been heard. */
export const signals = (page: Page) => read<number>(page, 'signals')
/** How many requests keep the screen on. */
export const held = (page: Page) => read<number>(page, 'held')

/** As during a call: until it is over, the sound does not come back. */
export const interruptSound = (page: Page) =>
  page.evaluate(() => {
    const { device } = window as unknown as { device: Device }
    device.blocked = true
    device.audio.change('interrupted')
  })
export const allowSound = (page: Page) => page.evaluate(() => void ((window as unknown as { device: Device }).device.blocked = false))

export const setHidden = (page: Page, hidden: boolean) =>
  page.evaluate((hidden) => {
    Object.defineProperty(document, 'hidden', { value: hidden, configurable: true })
    Object.defineProperty(document, 'visibilityState', { value: hidden ? 'hidden' : 'visible', configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
  }, hidden)
