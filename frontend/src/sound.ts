import { readonly, shallowRef, type Ref } from 'vue'

export type SoundState =
  /** Nobody has asked for it since the app was opened: browsers allow sounds only after a tap. */
  | 'off'
  /** Being started, or started again. */
  | 'starting'
  | 'on'
  /** It was asked for, but now it would not be heard. */
  | 'stopped'

/** What is used of Web Audio. */
export type Audio = Pick<
  AudioContext,
  'state' | 'currentTime' | 'destination' | 'resume' | 'suspend' | 'close' | 'decodeAudioData' | 'createBufferSource' | 'addEventListener'
>

/** Nothing here ever rejects: whatever happens to the sound must not stop the rest. */
export type Sound = {
  state: Readonly<Ref<SoundState>>
  /** Has to be called within a tap. The signal is heard once, as a trial. */
  start: () => Promise<void>
  stop: () => void
  /** The signal. Asked many times while it is being heard, it is heard only once more. False if it could not be heard. */
  play: () => Promise<boolean>
  /** Makes sure that it still works, and starts it again if the system allows it: always within a tap, often without. */
  check: () => Promise<void>
}

type Options = { open: () => Audio; load: () => Promise<ArrayBuffer> }

/** After a lock or a call it may never answer. */
const RESUME_MS = 1500
const CLOCK_MS = 250
const LOAD_MS = 5000
/** Beyond the length of the signal. */
const LATE_MS = 1000

const wait = (ms: number) => new Promise<undefined>((resolve) => setTimeout(resolve, ms))
const within = <T>(ms: number, promise: Promise<T>) => Promise.race([promise, wait(ms)])
const quietly = (promise: Promise<void>) => promise.catch(() => {})

export function createSound({ open, load }: Options): Sound {
  const state = shallowRef<SoundState>('off')
  let audio: Audio | null = null
  let signal: AudioBuffer | null = null
  let checking: Promise<void> | null = null
  let playing: Promise<boolean> | null = null
  let next: Promise<boolean> | null = null

  const close = () => {
    const old = audio
    audio = null
    checking = playing = next = null
    if (old) void quietly(old.close())
  }

  /** Safari may say that it is running while its time stands still: then nothing is heard. */
  const isAlive = async (current: Audio) => {
    if (current.state !== 'running') return false
    const before = current.currentTime
    await wait(CLOCK_MS)
    return current.state === 'running' && current.currentTime > before
  }

  const revive = async (current: Audio) => {
    if (!(await isAlive(current))) {
      if (current.state === 'running') await within(RESUME_MS, quietly(current.suspend()))
      await within(RESUME_MS, quietly(current.resume()))
      const alive = await isAlive(current)
      if (current === audio) state.value = alive ? 'on' : 'stopped'
    } else if (current === audio) state.value = 'on'
  }

  const check = (): Promise<void> => {
    if (!audio || !signal) return Promise.resolve()
    // At once, or the tap it may come from would no longer count. Even if another attempt is waiting: it may have had no tap.
    if (audio.state !== 'running') void quietly(audio.resume())
    if (checking) return checking
    const mine = revive(audio).finally(() => {
      if (checking === mine) checking = null
    })
    return (checking = mine)
  }

  /** True once it has been heard to the end, as far as the browser knows. */
  const ring = async (current: Audio, buffer: AudioBuffer) => {
    const source = current.createBufferSource()
    source.buffer = buffer
    source.connect(current.destination)
    const ended = new Promise<true>((resolve) => source.addEventListener('ended', () => resolve(true), { once: true }))
    source.start()
    const heard = (await within(buffer.duration * 1000 + LATE_MS, ended)) === true
    // Otherwise it would be heard whenever the sound comes back.
    if (!heard) source.stop()
    return heard
  }

  const signalOnce = async (): Promise<boolean> => {
    const current = audio
    try {
      // The second time after having started again a sound that was stuck.
      for (let attempt = 0; attempt < 2; attempt++) {
        if (current && state.value !== 'on') await check()
        if (!current || current !== audio || !signal || state.value !== 'on') return false
        if (await ring(current, signal)) return true
        if (current === audio) state.value = 'stopped'
      }
    } catch (error) {
      console.error('Signal not heard', error)
      if (current === audio) state.value = 'stopped'
    }
    return false
  }

  const begin = async (current: Audio): Promise<boolean> => {
    let heard = false
    try {
      const ready = async () => (signal ??= await current.decodeAudioData(await load()))
      const buffer = await within(LOAD_MS, ready())
      if (current !== audio) return false
      if (!buffer) throw new Error('The signal did not load in time')
      heard = await ring(current, buffer)
    } catch (error) {
      console.error('Sound not started', error)
    }
    if (current === audio) state.value = heard ? 'on' : 'stopped'
    return heard
  }

  const queue = (signalling: Promise<boolean>) => {
    const mine = signalling.finally(() => {
      if (playing === mine) playing = null
    })
    return (playing = mine)
  }

  const play = (): Promise<boolean> => {
    if (!audio) return Promise.resolve(false)
    if (!playing) return queue(signalOnce())
    const following = (next ??= playing.then(() => {
      // Started afresh, or stopped, in the meantime.
      if (next !== following) return false
      next = null
      return play()
    }))
    return following
  }

  return {
    state: readonly(state),
    async start() {
      // A new one: the old one may be stuck for good.
      close()
      state.value = 'starting'
      try {
        const current = open()
        audio = current
        void quietly(current.resume())
        current.addEventListener('statechange', () => {
          if (current !== audio || state.value === 'starting') return
          if (current.state === 'running') void check()
          else state.value = 'stopped'
        })
        await queue(begin(current))
      } catch (error) {
        console.error('Sound not available', error)
        state.value = 'stopped'
      }
    },
    stop() {
      close()
      state.value = 'off'
    },
    play,
    check,
  }
}

type AudioSessionNavigator = Navigator & { audioSession?: { type: string } }

/** The sound of this device. */
export const deviceSound = (url: string) =>
  createSound({
    open() {
      const { audioSession } = navigator as AudioSessionNavigator
      // Otherwise the silent mode of iPad and iPhone also silences Web Audio.
      if (audioSession) audioSession.type = 'playback'
      return new AudioContext()
    },
    async load() {
      const response = await fetch(url)
      if (!response.ok) throw new Error(`Signal not available: ${response.status}`)
      return response.arrayBuffer()
    },
  })
