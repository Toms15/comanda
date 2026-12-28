import { readonly, shallowRef, type Ref } from 'vue'

/** Returns the text of the QR framed right now, or null. */
export type ReadFrame = () => Promise<string | null>
export type Reading = { text: string; milliseconds: number }

/** Suspended: the device has taken the camera for a while, for example for a call, and will give it back. */
type ScannerState = 'off' | 'starting' | 'scanning' | 'suspended'

export type QrScanner = {
  state: Readonly<Ref<ScannerState>>
  /** The QR read, until the next start. */
  reading: Readonly<Ref<Reading | null>>
  /** Why the camera or the reader stopped, until the next start. */
  failure: Readonly<Ref<unknown>>
  /** Turns the camera on and looks for a QR. The camera goes off as soon as one is read. */
  start: () => Promise<void>
  stop: () => void
  /** Turns the camera off while the app is hidden: `resume` turns it on again only if it was in use. */
  pause: () => void
  resume: () => void
}

type Options = {
  openCamera: () => Promise<MediaStream>
  loadReader: () => Promise<ReadFrame>
  /** Shows the camera to the user, or null when it goes off. */
  show: (stream: MediaStream | null) => void
  /** Pause between two frames, which keeps the page responsive. */
  interval?: number
}

export function createQrScanner({ openCamera, loadReader, show, interval = 100 }: Options): QrScanner {
  const state = shallowRef<ScannerState>('off')
  const reading = shallowRef<Reading | null>(null)
  const failure = shallowRef<unknown>(null)
  let camera: MediaStream | null = null
  let paused = false
  // Permission and frames arrive late: what belongs to an earlier attempt is discarded.
  let attempt = 0

  const stop = () => {
    attempt++
    paused = false
    state.value = 'off'
    if (camera) turnOff(camera)
    camera = null
    show(null)
  }

  const fail = (error: unknown) => {
    stop()
    failure.value = error
  }

  const start = async () => {
    stop()
    const current = attempt
    state.value = 'starting'
    reading.value = null
    failure.value = null
    try {
      const readFrame = await loadReader()
      if (current !== attempt) return
      const opened = await openCamera()
      if (current !== attempt) return turnOff(opened)

      camera = opened
      const follow = () => {
        if (current !== attempt) return
        state.value = opened.getTracks().some((track) => track.muted) ? 'suspended' : 'scanning'
        // Again after a suspension, which may have paused the picture.
        if (state.value === 'scanning') show(opened)
      }
      for (const track of opened.getTracks()) {
        // Only the device ends a track by itself: stopping it from here fires no event.
        track.addEventListener('ended', () => {
          if (current === attempt) fail(new DOMException('The camera was taken away', 'NotReadableError'))
        })
        track.addEventListener('mute', follow)
        track.addEventListener('unmute', follow)
      }
      follow()

      const startedAt = performance.now()
      while (current === attempt) {
        const text = await readFrame()
        if (current !== attempt) return
        if (text !== null) {
          stop()
          reading.value = { text, milliseconds: performance.now() - startedAt }
          return
        }
        await new Promise((resolve) => setTimeout(resolve, interval))
      }
    } catch (error) {
      if (current === attempt) fail(error)
    }
  }

  return {
    state: readonly(state),
    reading: readonly(reading),
    failure: readonly(failure),
    start,
    stop,
    pause() {
      if (state.value === 'off') return
      stop()
      paused = true
    },
    resume() {
      if (paused) void start()
    },
  }
}

function turnOff(stream: MediaStream) {
  for (const track of stream.getTracks()) track.stop()
}
