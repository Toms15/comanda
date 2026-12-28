import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, test, type Page } from '@playwright/test'
import { login } from './login'

/** The first visit has stored the app on the device and the service worker answers for it. */
const readyOffline = (page: Page) =>
  expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller?.state)).toBe('activated')

test('after the first login the app reopens offline with the same user', async ({ page, context }) => {
  await login(page, 'cashier')
  await expect(page.getByRole('heading', { name: 'Cassa' })).toBeVisible()
  await readyOffline(page)

  await context.setOffline(true)
  const failed: string[] = []
  page.on('requestfailed', (request) => failed.push(new URL(request.url()).pathname))

  await page.reload()
  await expect(page.getByRole('heading', { name: 'Cassa' })).toBeVisible()
  await expect(page.getByText('cashier')).toBeVisible()

  await page.goto('/operatore')
  await expect(page).toHaveURL('/cassa')
  await expect(page.getByRole('heading', { name: 'Cassa' })).toBeVisible()

  // Everything but the API comes from the device.
  expect(failed.filter((path) => !path.startsWith('/api/'))).toEqual([])
})

test('the app can be installed, and its resources are stored on the device', async ({ page, context }) => {
  await page.goto('/')
  await readyOffline(page)
  await context.setOffline(true)

  const resources = await page.evaluate(async () => {
    const links = [...document.querySelectorAll<HTMLLinkElement>('link[href]')].map((link) => link.href)
    const manifestUrl = document.querySelector<HTMLLinkElement>('link[rel=manifest]')!.href
    const manifest = await (await fetch(manifestUrl)).json()
    const icons = manifest.icons.map((icon: { src: string }) => new URL(icon.src, manifestUrl).href)
    const responses = await Promise.all([...links, ...icons].map((url) => fetch(url)))
    return {
      manifest,
      responses: responses.map((response) => ({
        ok: response.ok,
        origin: new URL(response.url).origin,
        type: response.headers.get('Content-Type')?.split(';')[0],
      })),
    }
  })

  expect(resources.manifest).toMatchObject({ display: 'standalone', orientation: 'landscape', start_url: '/' })
  const types = resources.responses.map((response) => response.type)
  expect(types).toEqual(expect.arrayContaining(['application/json', 'image/png', 'image/svg+xml', 'text/css']))
  for (const response of resources.responses) {
    expect(response).toMatchObject({ ok: true, origin: new URL(page.url()).origin })
    expect(response.type).not.toBe('text/html')
  }
})

test('the service worker leaves the API and missing files to the server', async ({ page }) => {
  await page.goto('/')
  await readyOffline(page)

  for (const path of ['/api/sconosciuta', '/sanctum/sconosciuta', '/icons/sconosciuta.png', '/sconosciuto.js']) {
    const response = await page.goto(path)
    expect(response?.status()).toBe(404)
    expect(response?.fromServiceWorker()).toBe(false)
  }
})

/** The app on its own origin, where a new version can be published without touching the real build. */
async function serveApp(upstream: string) {
  let published = false
  const server = createServer(async (request, response) => {
    const answer = await fetch(new URL(request.url!, upstream))
    let body: string | Buffer = Buffer.from(await answer.arrayBuffer())
    if (published && request.url === '/sw.js') {
      const current = body.toString()
      body = current.replace(/(url:"index\.html",revision:")[^"]+/, '$1next')
      if (body === current) throw new Error('index.html is not in the precache')
    }
    if (published && request.url?.startsWith('/index.html')) {
      body = body.toString().replace('<title>Comanda', '<title>Comanda nuova')
    }
    response.writeHead(answer.status, { 'Content-Type': answer.headers.get('Content-Type') ?? '' }).end(body)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`,
    publishNewVersion: () => void (published = true),
    close: () => {
      server.closeAllConnections()
      server.close()
    },
  }
}

const returnToForeground = (page: Page) =>
  page.evaluate(() => void document.dispatchEvent(new Event('visibilitychange')))

test('a new version is proposed and applied only when the user asks', async ({ page, baseURL }) => {
  const app = await serveApp(baseURL!)
  try {
    const proposal = page.getByRole('status').filter({ hasText: 'nuova versione' })
    await page.goto(app.url)
    await readyOffline(page)
    await expect(proposal).toBeHidden()

    // Found while the app stays open, even though it is the very first visit.
    app.publishNewVersion()
    await returnToForeground(page)
    await expect(proposal).toBeVisible()
    await proposal.getByRole('button', { name: 'Più tardi' }).click()
    await expect(proposal).toBeHidden()

    // Reloading still opens the old version, and proposes the new one again.
    await page.reload()
    await expect(proposal).toBeVisible()
    await expect(page).toHaveTitle('Comanda')

    await proposal.getByRole('button', { name: 'Aggiorna ora' }).click()
    await expect(page).toHaveTitle('Comanda nuova')
    await expect(page.getByRole('heading', { name: 'Accedi a Comanda' })).toBeVisible()
    await expect(proposal).toBeHidden()
  } finally {
    app.close()
  }
})

test.describe('on an iPad', () => {
  const openedFrom = (page: Page, standalone: boolean) =>
    page.addInitScript((value) => {
      Object.defineProperty(navigator, 'standalone', { value })
      Object.defineProperty(navigator, 'maxTouchPoints', { value: 5 })
    }, standalone)
  const guide = (page: Page) => page.getByRole('heading', { name: 'Aggiungi Comanda alla schermata Home' })

  test('Safari guides to the Home screen, without blocking who only needs the browser', async ({ page }) => {
    await openedFrom(page, false)
    await page.goto('/')

    await expect(guide(page)).toBeVisible()
    await expect(page.getByText("Accedi dall'app installata")).toBeVisible()

    await page.getByRole('button', { name: 'Continua nel browser' }).click()
    await expect(page.getByRole('heading', { name: 'Accedi a Comanda' })).toBeVisible()
  })

  test('the installed app opens without the guide', async ({ page }) => {
    await openedFrom(page, true)
    await page.goto('/')

    await expect(page.getByRole('heading', { name: 'Accedi a Comanda' })).toBeVisible()
    await expect(guide(page)).toBeHidden()
  })
})
