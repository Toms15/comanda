import { expect, test, vi } from 'vitest'
import { createQrScanner } from './qr-scanner'

/** A camera whose track can be stopped by the app or ended by the device. */
function fakeStream() {
  const track = Object.assign(new EventTarget(), { live: true, muted: false, stop: () => void (track.live = false) })
  return { track, stream: { getTracks: () => [track] } as unknown as MediaStream }
}

function setUp() {
  const cameras: ReturnType<typeof fakeStream>[] = []
  let seen: string | null = null
  const openCamera = vi.fn(async () => {
    const camera = fakeStream()
    cameras.push(camera)
    return camera.stream
  })
  const show = vi.fn()
  const scanner = createQrScanner({ openCamera, loadReader: async () => async () => seen, show, interval: 1 })
  return { scanner, openCamera, cameras, show, frame: (text: string | null) => void (seen = text) }
}

const live = (cameras: ReturnType<typeof fakeStream>[]) => cameras.filter(({ track }) => track.live).length

test('it reads the first QR framed, then turns the camera off', async () => {
  const { scanner, cameras, frame } = setUp()
  void scanner.start()
  await vi.waitFor(() => expect(scanner.state.value).toBe('scanning'))
  expect(live(cameras)).toBe(1)
  expect(scanner.reading.value).toBeNull()

  frame('contenuto')
  await vi.waitFor(() => expect(scanner.reading.value?.text).toBe('contenuto'))
  expect(scanner.state.value).toBe('off')
  expect(live(cameras)).toBe(0)
})

test('hiding the app turns the camera off and coming back turns it on again', async () => {
  const { scanner, cameras } = setUp()
  void scanner.start()
  await vi.waitFor(() => expect(scanner.state.value).toBe('scanning'))

  scanner.pause()
  expect(live(cameras)).toBe(0)
  scanner.resume()
  await vi.waitFor(() => expect(scanner.state.value).toBe('scanning'))
  expect(live(cameras)).toBe(1)
})

test('coming back does not turn on a camera the user was not using', async () => {
  const { scanner, openCamera } = setUp()
  scanner.pause()
  scanner.resume()
  expect(openCamera).not.toHaveBeenCalled()

  void scanner.start()
  await vi.waitFor(() => expect(scanner.state.value).toBe('scanning'))
  scanner.stop()
  scanner.resume()
  expect(scanner.state.value).toBe('off')
  expect(openCamera).toHaveBeenCalledTimes(1)
})

test('a camera granted after leaving the page is turned off at once', async () => {
  const { scanner, openCamera } = setUp()
  const { stream, track } = fakeStream()
  let grant = () => {}
  openCamera.mockImplementationOnce(() => new Promise((resolve) => (grant = () => resolve(stream))))

  const started = scanner.start()
  await vi.waitFor(() => expect(openCamera).toHaveBeenCalled())
  scanner.stop()
  grant()
  await started
  expect(track.live).toBe(false)
  expect(scanner.state.value).toBe('off')
})

test('a failure is reported, and the user can try again', async () => {
  const { scanner, openCamera } = setUp()
  const denied = new DOMException('', 'NotAllowedError')
  openCamera.mockRejectedValueOnce(denied)

  await scanner.start()
  expect(scanner.failure.value).toBe(denied)
  expect(scanner.state.value).toBe('off')

  void scanner.start()
  await vi.waitFor(() => expect(scanner.state.value).toBe('scanning'))
  expect(scanner.failure.value).toBeNull()
  scanner.stop()
})

test('a camera taken away by the device is reported', async () => {
  const { scanner, cameras } = setUp()
  void scanner.start()
  await vi.waitFor(() => expect(scanner.state.value).toBe('scanning'))
  cameras[0]!.track.dispatchEvent(new Event('ended'))
  expect(scanner.state.value).toBe('off')
  expect(scanner.failure.value).toMatchObject({ name: 'NotReadableError' })
})

test('a camera suspended by the device is explained, and works again when it comes back', async () => {
  const { scanner, cameras, show, frame } = setUp()
  void scanner.start()
  await vi.waitFor(() => expect(scanner.state.value).toBe('scanning'))
  const { track, stream } = cameras[0]!
  const setMuted = (muted: boolean) => {
    track.muted = muted
    track.dispatchEvent(new Event(muted ? 'mute' : 'unmute'))
  }

  setMuted(true)
  expect(scanner.state.value).toBe('suspended')
  expect(scanner.failure.value).toBeNull()
  expect(track.live).toBe(true)

  show.mockClear()
  setMuted(false)
  expect(scanner.state.value).toBe('scanning')
  // The device may have paused the picture too.
  expect(show).toHaveBeenCalledWith(stream)
  frame('contenuto')
  await vi.waitFor(() => expect(scanner.reading.value?.text).toBe('contenuto'))

  setMuted(true)
  expect(scanner.state.value).toBe('off')
})

test('a camera that starts suspended is shown at once, and reads when the device frees it', async () => {
  const { scanner, openCamera, show, frame } = setUp()
  const { track, stream } = fakeStream()
  track.muted = true
  openCamera.mockResolvedValueOnce(stream)

  void scanner.start()
  await vi.waitFor(() => expect(scanner.state.value).toBe('suspended'))
  expect(show).toHaveBeenLastCalledWith(stream)

  track.muted = false
  track.dispatchEvent(new Event('unmute'))
  expect(scanner.state.value).toBe('scanning')
  frame('contenuto')
  await vi.waitFor(() => expect(scanner.reading.value?.text).toBe('contenuto'))
})
