import { BarcodeDetector, prepareZXingModule, purgeZXingModule } from 'barcode-detector/ponyfill'
// Installed by barcode-detector, not listed in package.json: the two must always be the same version.
import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url'
import type { ReadFrame } from './qr-scanner'

// Always the same object: with a new function the library would start another WebAssembly instance.
const overrides = { locateFile: () => wasmUrl }

/** Starts ZXing from our own origin, where the service worker answers offline: by default it would come from a CDN. */
export async function loadQrReader(video: () => HTMLVideoElement | null): Promise<ReadFrame> {
  try {
    await prepareZXingModule({ overrides, fireImmediately: true })
  } catch (error) {
    // The library remembers the failure too, and would repeat it at every attempt.
    purgeZXingModule()
    throw error
  }
  // Never the browser's own BarcodeDetector: iOS has none, and every device must read in the same way.
  const detector = new BarcodeDetector({ formats: ['qr_code'] })
  return async () => {
    const element = video()
    if (!element || element.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return null
    const [code] = await detector.detect(element)
    return code?.rawValue ?? null
  }
}
