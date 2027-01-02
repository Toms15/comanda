import type { Page } from '@playwright/test'
import { encode } from 'uqr'

type Camera = { live: () => number; opened: () => number; show: (source: string | null) => Promise<void> }
const withCamera = <T>(page: Page, run: (camera: Camera, source: string | null) => T | Promise<T>, source: string | null = null) =>
  page.evaluate(`(${run})(window.camera, ${JSON.stringify(source)})`) as Promise<T>

/** A camera that exists only in the test, and sees what the test puts in front of it. The reader of the QRs is the real one. */
export const fakeCamera = (page: Page, { denied = false } = {}) =>
  page.addInitScript((denied) => {
    const tracks: MediaStreamTrack[] = []
    let picture: ImageBitmap | null = null
    const getUserMedia = async () => {
      if (denied) throw new DOMException('No', 'NotAllowedError')
      const canvas = Object.assign(document.createElement('canvas'), { width: 1280, height: 720 })
      const context = canvas.getContext('2d')!
      const draw = () => {
        context.fillStyle = '#777'
        context.fillRect(0, 0, canvas.width, canvas.height)
        if (!picture) return
        const scale = Math.min(canvas.width / picture.width, canvas.height / picture.height)
        const [width, height] = [picture.width * scale, picture.height * scale]
        context.drawImage(picture, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height)
      }
      draw()
      const stream = canvas.captureStream(20)
      const timer = setInterval(() => (stream.getTracks().every(({ readyState }) => readyState === 'ended') ? clearInterval(timer) : draw()), 50)
      tracks.push(...stream.getTracks())
      return stream
    }
    Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia }, configurable: true })
    const camera: Camera = {
      live: () => tracks.filter(({ readyState }) => readyState === 'live').length,
      opened: () => tracks.length,
      async show(source) {
        picture = source === null ? null : await createImageBitmap(await (await fetch(source)).blob())
      },
    }
    Object.assign(window, { camera })
  }, denied)

/** How many cameras are on. */
export const liveCameras = (page: Page) => withCamera(page, (camera) => camera.live())
/** Nothing in front of the camera, or a picture, as that of the screen of another device. */
export const frame = (page: Page, picture: Buffer | null) =>
  withCamera(page, (camera, source) => camera.show(source), picture && `data:image/png;base64,${picture.toString('base64')}`)

/** A QR with this text in front of the camera. */
export const frameText = (page: Page, text: string) => {
  const { data, size } = encode(text, { ecc: 'M', boostEcc: false, border: 4 })
  const scale = 6
  const header = Buffer.alloc(54)
  const width = size * scale
  const stride = Math.ceil((width * 3) / 4) * 4
  header.write('BM')
  header.writeUInt32LE(54 + stride * width, 2)
  header.writeUInt32LE(54, 10)
  header.writeUInt32LE(40, 14)
  header.writeInt32LE(width, 18)
  // From the top.
  header.writeInt32LE(-width, 22)
  header.writeUInt16LE(1, 26)
  header.writeUInt16LE(24, 28)
  const pixels = Buffer.alloc(stride * width, 0xff)
  for (let y = 0; y < width; y++) for (let x = 0; x < width; x++) if (data[Math.floor(y / scale)]![Math.floor(x / scale)]) pixels.fill(0, y * stride + x * 3, y * stride + x * 3 + 3)
  return withCamera(page, (camera, source) => camera.show(source), `data:image/bmp;base64,${Buffer.concat([header, pixels]).toString('base64')}`)
}
