import { computed, onBeforeUnmount, onMounted, type Ref } from 'vue'
import { openRearCamera } from './camera'
import { explainScanProblem } from './camera-problem'
import { createQrScanner } from './qr-scanner'

/** What the camera is doing, in the words of who holds the device. */
export const CAMERA_TEXT = {
  off: '',
  starting: 'Avvio della fotocamera…',
  scanning: 'Inquadra il QR: deve entrare tutto e restare fermo.',
  suspended:
    "Il dispositivo ha sospeso la fotocamera, per esempio per una chiamata o un'altra app. Riparte da sola appena torna libera; se non succede, fermala e riavviala.",
}

/**
 * The camera of a component, shown in its `video`: off while the app is hidden, and for good once the component is gone.
 * `accept` is told what is in every frame, and answers whether the camera has done: otherwise it goes on looking.
 */
export function useQrCamera(video: Readonly<Ref<HTMLVideoElement | null>>, accept: (text: string | null) => boolean = (text) => text !== null) {
  const { state, reading, failure, start, stop, pause, resume } = createQrScanner({
    openCamera: openRearCamera,
    // Loaded on demand: the reader is large.
    async loadReader() {
      const { loadQrReader } = await import('./qr-reader')
      const read = await loadQrReader(() => video.value)
      return async () => {
        const text = await read()
        return accept(text) ? text : null
      }
    },
    show(stream) {
      if (!video.value) return
      video.value.srcObject = stream
      // Refused only when the camera goes off in the meantime.
      if (stream) video.value.play().catch(() => {})
    },
  })
  const followVisibility = () => (document.visibilityState === 'hidden' ? pause() : resume())
  onMounted(() => document.addEventListener('visibilitychange', followVisibility))
  onBeforeUnmount(() => {
    document.removeEventListener('visibilitychange', followVisibility)
    stop()
  })
  return { state, reading, problem: computed(() => (failure.value ? explainScanProblem(failure.value) : null)), start, stop }
}
