import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test as base, type Page } from '@playwright/test'
import { encode } from 'uqr'
import { REALISTIC_SIZE, trialOrder } from '../src/trial-order'

const PUBLIC = '../backend/public'

/** A one-second video of a still QR, in the raw format Chromium accepts as a camera. */
function qrVideo(text: string): Buffer {
  const [width, height, modulePixels] = [1280, 720, 5]
  const { data, size } = encode(text, { ecc: 'M', boostEcc: false, border: 4 })
  const left = Math.floor((width - size * modulePixels) / 2)
  const top = Math.floor((height - size * modulePixels) / 2)
  const luma = Buffer.alloc(width * height, 0xeb)
  for (let y = 0; y < size * modulePixels; y++) {
    for (let x = 0; x < size * modulePixels; x++) {
      if (data[Math.floor(y / modulePixels)]![Math.floor(x / modulePixels)]) luma[(top + y) * width + left + x] = 0x10
    }
  }
  const frame = Buffer.concat([Buffer.from('FRAME\n'), luma, Buffer.alloc((width * height) / 2, 0x80)])
  const header = Buffer.from(`YUV4MPEG2 W${width} H${height} F10:1 Ip A1:1 C420jpeg\n`)
  return Buffer.concat([header, ...Array<Buffer>(10).fill(frame)])
}

// The camera is a browser option, so the video must exist before the browser starts.
const test = base.extend<object, { cameraVideo: string }>({
  cameraVideo: [
    async ({}, use, { project, workerIndex }) => {
      mkdirSync(project.outputDir, { recursive: true })
      const file = join(project.outputDir, `camera-${workerIndex}.y4m`)
      writeFileSync(file, qrVideo(trialOrder(REALISTIC_SIZE)))
      await use(file)
    },
    { scope: 'worker' },
  ],
  launchOptions: [
    async ({ cameraVideo }, use) => {
      await use({
        // The full browser: Playwright's lighter headless shell has no camera permission.
        channel: 'chromium',
        args: ['--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${cameraVideo}`],
      })
    },
    { scope: 'worker' },
  ],
})

const startCamera = (page: Page) => page.getByRole('button', { name: 'Avvia fotocamera' }).click()
const readyOffline = (page: Page) =>
  expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller?.state)).toBe('activated')

test('with no network it reads a QR as large as a real order, and never asks other servers for anything', async ({
  page,
  context,
  baseURL,
}) => {
  await context.grantPermissions(['camera'])
  const foreign: string[] = []
  context.on('request', (request) => {
    if (/^https?:/.test(request.url()) && new URL(request.url()).origin !== baseURL) foreign.push(request.url())
  })

  // Only the login page is ever opened online: the trial page and its reader come from the precache.
  await page.goto('/')
  await readyOffline(page)
  await context.setOffline(true)
  await page.reload()
  await page.getByRole('link', { name: 'Prova lettura QR' }).click()

  // Already there before the result, or VoiceOver would not announce it.
  await expect(page.getByRole('status')).toBeAttached()
  await startCamera(page)
  await expect(page.getByRole('status')).toContainText('Misura 4 letta: contenuto identico')
  await expect(page.getByText(trialOrder(REALISTIC_SIZE))).toBeVisible()
  expect(foreign).toEqual([])
})

test.describe('QR reader', () => {
  // Otherwise the wasm could come from the service worker, out of the test's reach.
  test.use({ serviceWorkers: 'block', permissions: ['camera'] })

  test('it starts once, however many QRs are read', async ({ page }) => {
    await page.addInitScript(() => {
      const counter = { instances: 0 }
      Object.assign(window, { counter })
      for (const name of ['instantiate', 'instantiateStreaming'] as const) {
        const original = WebAssembly[name] as (...args: unknown[]) => Promise<unknown>
        Object.assign(WebAssembly, {
          [name]: async (...args: unknown[]) => {
            const result = await original(...args)
            counter.instances++
            return result
          },
        })
      }
    })
    await page.goto('/prova-qr')
    await startCamera(page)
    for (let reading = 0; reading < 3; reading++) {
      await page.getByRole('button', { name: 'Leggi un altro QR' }).click()
      await expect(page.getByRole('status')).toContainText('contenuto identico')
    }
    expect(await page.evaluate(() => (window as unknown as { counter: { instances: number } }).counter.instances)).toBe(1)
  })

  test('after a failed load, trying again is enough', async ({ page }) => {
    await page.route('**/*.wasm', (route) => route.abort())
    await page.goto('/prova-qr')
    await startCamera(page)
    await expect(page.getByRole('alert')).toContainText('Il lettore non si è avviato')

    await page.unroute('**/*.wasm')
    await page.getByRole('button', { name: 'Riprova' }).click()
    await expect(page.getByRole('status')).toContainText('contenuto identico')
  })
})

test('the QR shown grows up to the largest one', async ({ page }) => {
  await page.goto('/prova-qr')
  await page.getByRole('tab', { name: 'Mostra' }).click()
  await expect(page.getByRole('status')).toContainText('Ordine grande ma realistico')
  await expect(page.getByRole('img', { name: 'QR di prova con 8 prodotti' })).toBeVisible()

  const grow = page.getByRole('button', { name: 'Aumenta' })
  while (await grow.isEnabled()) await grow.click()
  await expect(page.getByRole('status')).toContainText('Misura 8 di 8')
  await expect(page.getByRole('status')).toContainText('versione 40')
})

test('a denied camera explains how to restore the permission', async ({ page }) => {
  // Nobody grants the permission, and a headless browser denies it.
  await page.goto('/prova-qr')
  await startCamera(page)
  await expect(page.getByRole('alert')).toContainText('Il permesso per la fotocamera è negato.')
  await expect(page.getByRole('alert')).toContainText('Impostazioni sito web')
  await expect(page.getByRole('button', { name: 'Riprova' })).toBeVisible()
})

test('the camera goes off with the app hidden, comes back with it, and stops leaving the page', async ({ page }) => {
  await page.addInitScript(() => {
    // An empty picture, so that the camera stays on.
    const opened: MediaStreamTrack[] = []
    navigator.mediaDevices.getUserMedia = async () => {
      const canvas = document.createElement('canvas')
      canvas.getContext('2d')!.fillRect(0, 0, canvas.width, canvas.height)
      const stream = canvas.captureStream(10)
      opened.push(...stream.getTracks())
      return stream
    }
    Object.assign(window, { liveCameras: () => opened.filter((track) => track.readyState === 'live').length })
  })
  const liveCameras = () => page.evaluate(() => (window as unknown as { liveCameras: () => number }).liveCameras())
  const setVisibility = (value: string) =>
    page.evaluate((state) => {
      Object.defineProperty(document, 'visibilityState', { value: state, configurable: true })
      document.dispatchEvent(new Event('visibilitychange'))
    }, value)
  const framing = page.getByText('Inquadra il QR')

  await page.goto('/prova-qr')
  await startCamera(page)
  await expect(framing).toBeVisible()
  expect(await liveCameras()).toBe(1)

  await setVisibility('hidden')
  expect(await liveCameras()).toBe(0)
  await setVisibility('visible')
  await expect(framing).toBeVisible()
  expect(await liveCameras()).toBe(1)

  await page.getByRole('tab', { name: 'Mostra' }).click()
  await expect(framing).toBeHidden()
  expect(await liveCameras()).toBe(0)

  await page.getByRole('tab', { name: 'Leggi' }).click()
  await startCamera(page)
  await expect(framing).toBeVisible()
  await page.getByRole('link', { name: "Torna all'app" }).click()
  await expect(page.getByRole('heading', { name: 'Accedi a Comanda' })).toBeVisible()
  expect(await liveCameras()).toBe(0)
})

test('the whole build is in the precache, QR reader included', async ({ request }) => {
  const built = ['assets', 'icons'].flatMap((folder) => readdirSync(join(PUBLIC, folder)).map((name) => `${folder}/${name}`))
  const wasm = built.filter((file) => file.endsWith('.wasm'))
  expect(wasm).toHaveLength(1)
  const worker = readFileSync(join(PUBLIC, 'sw.js'), 'utf8')
  expect(built.filter((file) => !worker.includes(`"${file}"`))).toEqual([])

  const response = await request.get(`/${wasm[0]}`)
  expect(response.headers()['content-type']).toBe('application/wasm')
})
