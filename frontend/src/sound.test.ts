import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { createSound, deviceSound, type Audio } from './sound'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const CHIME = 0.9

/** As Web Audio on an iPad: time goes by only while it is running, and a sound ends only if time does. */
class FakeAudio extends EventTarget {
  state: AudioContextState = 'suspended'
  destination = {} as AudioDestinationNode
  started = 0
  /** Those heard to the end. */
  ended = 0
  /** The system does not give the sound back. */
  held = false
  /** Says to be running, but is not. */
  stuck = false
  private elapsed = 0
  private since = 0

  get currentTime() {
    return this.elapsed + (this.state === 'running' && !this.stuck ? (Date.now() - this.since) / 1000 : 0)
  }
  change(state: AudioContextState | 'interrupted') {
    this.elapsed = this.currentTime
    this.since = Date.now()
    this.state = state as AudioContextState
    this.dispatchEvent(new Event('statechange'))
  }
  resume = vi.fn(() => {
    // As WebKit: it may never answer.
    if (this.held) return new Promise<void>(() => {})
    if (this.state !== 'running') this.change('running')
    return Promise.resolve()
  })
  suspend = vi.fn(async () => {
    this.change('suspended')
    this.stuck = false
  })
  close = vi.fn(async () => {
    this.state = 'closed'
  })
  decodeAudioData = async () => ({ duration: CHIME }) as AudioBuffer
  createBufferSource() {
    let timer: ReturnType<typeof setInterval> | undefined
    const source = Object.assign(new EventTarget(), {
      buffer: null,
      connect: () => {},
      stop: () => clearInterval(timer),
      start: () => {
        this.started++
        const end = this.currentTime + CHIME
        timer = setInterval(() => {
          if (this.currentTime < end) return
          clearInterval(timer)
          this.ended++
          source.dispatchEvent(new Event('ended'))
        }, 50)
      },
    })
    return source as unknown as AudioBufferSourceNode
  }
}

function openDevice({ held = false, load = async () => new ArrayBuffer(8) }: { held?: boolean; load?: () => Promise<ArrayBuffer> } = {}) {
  const opened: FakeAudio[] = []
  const device = { held }
  const sound = createSound({
    open: () => {
      const audio = new FakeAudio()
      audio.held = device.held
      opened.push(audio)
      return audio as unknown as Audio
    },
    load,
  })
  const last = () => opened.at(-1)!
  return { sound, opened, device, last, played: () => opened.reduce((sum, { started }) => sum + started, 0) }
}
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms)

async function inService() {
  const device = openDevice()
  void device.sound.start()
  await pass(2000)
  expect(device.sound.state.value).toBe('on')
  return device
}

describe('starting the service', () => {
  test('is silent until the operator asks for it', async () => {
    const { sound, opened } = openDevice()
    expect(sound.state.value).toBe('off')
    expect(await sound.play()).toBe(false)
    await sound.check()
    expect(opened).toEqual([])
  })

  test('unlocks the sound within the tap itself, and lets it be heard', async () => {
    const { sound, last, played } = openDevice()
    void sound.start()
    // Safari allows it only now: nothing may be awaited before.
    expect(last().resume).toHaveBeenCalled()
    expect(sound.state.value).toBe('starting')
    await pass(2000)
    expect(sound.state.value).toBe('on')
    expect(played()).toBe(1)
  })

  test('never says to be on if the device stays silent, and a new tap starts afresh', async () => {
    const { sound, device, opened } = openDevice({ held: true })
    void sound.start()
    await pass(10_000)
    expect(sound.state.value).toBe('stopped')

    device.held = false
    void sound.start()
    await pass(2000)
    expect(sound.state.value).toBe('on')
    expect(opened).toHaveLength(2)
    expect(opened[0]!.close).toHaveBeenCalled()
  })

  test.each([
    ['the file is missing', { load: () => Promise.reject(new Error('404')) }],
    ['the file never arrives', { load: () => new Promise<ArrayBuffer>(() => {}) }],
  ])('says so if %s', async (_, options) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { sound } = openDevice(options)
    void sound.start()
    await pass(10_000)
    expect(sound.state.value).toBe('stopped')
  })

  test('says so if the browser has no sound at all', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const sound = createSound({
      open: () => {
        throw new TypeError('AudioContext is not a constructor')
      },
      load: async () => new ArrayBuffer(8),
    })
    await sound.start()
    expect(sound.state.value).toBe('stopped')
    expect(await sound.play()).toBe(false)
  })

  test('is over when the operator leaves', async () => {
    const { sound, last, played } = await inService()
    sound.stop()
    expect(sound.state.value).toBe('off')
    expect(last().close).toHaveBeenCalled()
    expect(await sound.play()).toBe(false)
    expect(played()).toBe(1)
  })

  test('leaving while it starts leaves it off', async () => {
    const { sound } = openDevice()
    void sound.start()
    sound.stop()
    await pass(10_000)
    expect(sound.state.value).toBe('off')
  })

  test('leaving before the file has arrived, nothing is heard once it does', async () => {
    let arrive = (_: ArrayBuffer) => {}
    const { sound, played } = openDevice({ load: () => new Promise((resolve) => (arrive = resolve)) })
    void sound.start()
    await pass(100)
    sound.stop()
    arrive(new ArrayBuffer(8))
    await pass(3000)
    expect(played()).toBe(0)
    expect(sound.state.value).toBe('off')
  })

  test('asks to be heard in silent mode too, before opening the sound', () => {
    const audioSession = { type: 'auto' }
    const types: string[] = []
    vi.stubGlobal('navigator', { audioSession })
    vi.stubGlobal('fetch', () => new Promise(() => {}))
    vi.stubGlobal(
      'AudioContext',
      class extends FakeAudio {
        constructor() {
          super()
          types.push(audioSession.type)
        }
      },
    )
    void deviceSound('new-order.wav').start()
    expect(types).toEqual(['playback'])
  })
})

describe('a signal', () => {
  test('is heard once', async () => {
    const { sound, played } = await inService()
    const heard = sound.play()
    await pass(2000)
    expect(await heard).toBe(true)
    expect(played()).toBe(2)
  })

  test('many at once never overlap: one more follows the one being heard', async () => {
    const { sound, played } = await inService()
    void sound.play()
    await pass(100)
    for (let order = 0; order < 20; order++) void sound.play()
    expect(played()).toBe(2)
    await pass(10_000)
    expect(played()).toBe(3)
  })

  test('asked while the service starts, is heard just after', async () => {
    const { sound, played } = openDevice()
    void sound.start()
    const heard = sound.play()
    await pass(5000)
    expect(await heard).toBe(true)
    expect(played()).toBe(2)
  })

  test('if the sound turns out to be stuck, it is started again and heard', async () => {
    const { sound, last } = await inService()
    last().change('running')
    last().stuck = true
    const heard = sound.play()
    await pass(10_000)
    expect(await heard).toBe(true)
    expect(last().suspend).toHaveBeenCalled()
    expect(sound.state.value).toBe('on')
  })
})

describe('when the system takes the sound away', () => {
  test('says so at once, and comes back by itself with the system', async () => {
    const { sound, last } = await inService()
    last().held = true
    last().change('interrupted')
    expect(sound.state.value).toBe('stopped')

    last().change('running')
    await pass(1000)
    expect(sound.state.value).toBe('on')
  })

  test('a signal meanwhile is not heard, and does not come later as if it were new', async () => {
    const { sound, last, played } = await inService()
    last().held = true
    last().change('interrupted')
    const heard = sound.play()
    await pass(10_000)
    expect(await heard).toBe(false)
    expect(sound.state.value).toBe('stopped')
    last().held = false
    await Promise.all([sound.check(), pass(5000)])
    expect(sound.state.value).toBe('on')
    expect(played()).toBe(1)
  })

  test('a signal interrupted halfway is given up, not finished once the sound is back', async () => {
    const { sound, last } = await inService()
    void sound.play()
    await pass(100)
    last().held = true
    last().change('interrupted')
    await pass(10_000)
    last().held = false
    await Promise.all([sound.check(), pass(5000)])
    expect(sound.state.value).toBe('on')
    // Only the trial.
    expect(last().ended).toBe(1)
  })

  test('back in the foreground it is tried again, without any sound', async () => {
    const { sound, last, played } = await inService()
    last().change('interrupted')
    await Promise.all([sound.check(), pass(3000)])
    expect(sound.state.value).toBe('on')
    expect(played()).toBe(1)
  })

  test('the first tap anywhere asks again within the tap, even while another attempt is waiting', async () => {
    const { sound, last } = await inService()
    last().held = true
    last().change('interrupted')
    void sound.check()
    last().resume.mockClear()
    last().held = false
    void sound.check()
    expect(last().resume).toHaveBeenCalled()
    await pass(3000)
    expect(sound.state.value).toBe('on')
  })

  test('a clock that stands still is not taken for a working sound', async () => {
    const { sound, last } = await inService()
    last().change('running')
    last().stuck = true
    last().suspend.mockImplementation(async () => {})
    await Promise.all([sound.check(), pass(5000)])
    expect(sound.state.value).toBe('stopped')
  })
})
