import { BarcodeDetector, prepareZXingModule } from 'barcode-detector/ponyfill'
// Installed by barcode-detector, not listed in package.json: the two must always be the same version.
import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url'
import type { ReadFrame } from './qr-scanner'

/** Starts ZXing from our own origin, where the service worker answers offline: by default it would come from a CDN. */
export async function loadQrReader(video: () => HTMLVideoElement | null): Promise<ReadFrame> {
  await prepareZXingModule({ overrides: { locateFile: () => wasmUrl }, fireImmediately: true })
  // Never the browser's own BarcodeDetector: iOS has none, and every device must read in the same way.
  const detector = new BarcodeDetector({ formats: ['qr_code'] })
  return async () => {
    const element = video()
    if (!element || element.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return null
    const [code] = await detector.detect(element)
    return code?.rawValue ?? null
  }
}
