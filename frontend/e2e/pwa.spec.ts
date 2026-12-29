import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, test, type Locator, type Page } from '@playwright/test'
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

/** The app on its own origin, where new versions can be published without touching the real build. */
async function serveApp(upstream: string) {
  let version = ''
  let broken: string[] = []
  let delay = 0
  let workerPrelude = ''
  let consentScript = ''
  let startupBroken = false
  let missingOnce = ''
  let onWorkerRequest = () => {}
  const server = createServer(async (request, response) => {
    if (request.url === '/sw.js') onWorkerRequest()
    if (broken.includes(new URL(request.url!, upstream).pathname)) return response.destroy()
    if (request.url === missingOnce) {
      missingOnce = ''
      return response.writeHead(404).end()
    }
    if (request.url?.startsWith('/index.html')) await new Promise((resolve) => setTimeout(resolve, delay))
    const answer = await fetch(new URL(request.url!, upstream))
    let body: string | Buffer = Buffer.from(await answer.arrayBuffer())
    if (version && request.url === '/sw.js') {
      const current = body.toString()
      body = current.replace(/(url:"index\.html",revision:")[^"]+/, `$1${version}`)
      if (body === current) throw new Error('index.html is not in the precache')
    }
    if (request.url === '/sw.js') body = workerPrelude + body.toString()
    if (consentScript && request.url === '/sw-consent.js') body = consentScript
    if (version && request.url?.startsWith('/index.html')) {
      body = body.toString().replace('<title>Comanda', `<title>Comanda ${version}`)
      if (startupBroken) body = body.replace(/<script type="module"[^>]*>/, '<script type="broken">')
    }
    response.writeHead(answer.status, { 'Content-Type': answer.headers.get('Content-Type') ?? '' }).end(body)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`,
    publish: (name: string) => void (version = name),
    /** Requests for these paths fail as with no connection. */
    breakPaths: (...paths: string[]) => void (broken = paths),
    /** Makes every download of a new version last this long. */
    slowDown: (milliseconds: number) => void (delay = milliseconds),
    /** Runs this code first in every service worker, as if the browser were different. */
    alterWorker: (code: string) => void (workerPrelude = code),
    /** Publishes this in place of public/sw-consent.js. */
    replaceConsent: (code: string) => void (consentScript = code),
    onWorkerRequest: (listener: () => void) => void (onWorkerRequest = listener),
    /** The next request for this path finds nothing. */
    missOnce: (path: string) => void (missingOnce = path),
    /** The versions published from now on never start. */
    breakStartup: (broken: boolean) => void (startupBroken = broken),
    close: () => {
      server.closeAllConnections()
      server.close()
    },
  }
}

const updateTest = test.extend<{ app: Awaited<ReturnType<typeof serveApp>> }>({
  app: async ({ baseURL }, use) => {
    const app = await serveApp(baseURL!)
    await use(app)
    app.close()
  },
})

const returnToForeground = (page: Page) =>
  page.evaluate(() => void document.dispatchEvent(new Event('visibilitychange')))
const proposal = (page: Page) => page.getByRole('status').filter({ hasText: 'nuova versione' })
const updateNow = (page: Page) => proposal(page).getByRole('button', { name: 'Aggiorna ora' })

updateTest('a new version is proposed and applied only when the user asks', async ({ page, app }) => {
  await page.goto(app.url)
  await readyOffline(page)
  await expect(proposal(page)).toBeHidden()

  // Found while the app stays open, even though it is the very first visit.
  app.publish('nuova')
  await returnToForeground(page)
  await expect(proposal(page)).toBeVisible()
  await proposal(page).getByRole('button', { name: 'Più tardi' }).click()
  await expect(proposal(page)).toBeHidden()

  // Reloading still opens the old version, and proposes the new one again.
  await page.reload()
  await expect(proposal(page)).toBeVisible()
  await expect(page).toHaveTitle('Comanda')

  await updateNow(page).click()
  await expect(page).toHaveTitle('Comanda nuova')
  await expect(page.getByRole('heading', { name: 'Accedi a Comanda' })).toBeVisible()
  await expect(proposal(page)).toBeHidden()
})

updateTest('news this version does not understand lead to the update, even if it had been postponed', async ({ context, app }) => {
  const page = await context.newPage()
  let entries: unknown[] = []
  let requests = 0
  await context.route('**/sanctum/csrf-cookie', (route) => route.fulfill({ status: 204 }))
  await context.route('**/api/user', (route) => route.fulfill({ json: { username: 'cassa', role: 'cashier' } }))
  await context.route('**/api/sync', (route) => {
    requests++
    return route.fulfill({ json: { entries, cursor: entries.length, more: false } })
  })
  await context.addInitScript(() =>
    localStorage.setItem('comanda.user', JSON.stringify({ username: 'cassa', role: 'cashier' })),
  )
  await page.goto(app.url)
  await readyOffline(page)
  const field = page.getByLabel('Numero del primo foglietto')
  const usual = await field.boundingBox()
  app.publish('nuova')
  await returnToForeground(page)
  await expect(updateNow(page)).toBeVisible()
  // Nothing moves under the finger of who is working.
  expect(await field.boundingBox()).toEqual(usual)
  // On a phone too it stays in the row of the title.
  await page.setViewportSize({ width: 390, height: 844 })
  const middle = async (item: Locator) => item.evaluate((element) => (({ top, bottom }) => (top + bottom) / 2)(element.getBoundingClientRect()))
  expect(await middle(updateNow(page))).toBeCloseTo(await middle(page.getByRole('heading', { name: 'Cassa' })), 0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
  await updateNow(page).click()
  await page.getByRole('dialog', { name: 'Nuova versione' }).getByRole('button', { name: 'Più tardi' }).click()
  await expect(proposal(page)).toBeHidden()

  entries = [{ type: 'novità', data: {} }]
  await expect(page.getByText('Se compare «Aggiorna ora», toccalo', { exact: false }).first()).toBeVisible()
  await expect(proposal(page)).toBeVisible()

  // One check only, not one at every attempt.
  let checks = 0
  app.onWorkerRequest(() => checks++)
  const before = requests
  await expect.poll(() => requests, { timeout: 15_000 }).toBeGreaterThan(before)
  expect(checks).toBe(0)

  await expect(page).toHaveTitle('Comanda')
  await updateNow(page).click()
  await page.getByRole('dialog', { name: 'Nuova versione' }).getByRole('button', { name: 'Aggiorna ora' }).click()
  await expect(page).toHaveTitle('Comanda nuova')
})

updateTest('closing the app never applies a new version, and each one needs its own approval', async ({ context, app }) => {
  const reopen = async () => {
    await Promise.all(context.pages().map((page) => page.close()))
    // With no page left, a waiting version would become active now.
    await new Promise((resolve) => setTimeout(resolve, 500))
    const page = await context.newPage()
    await page.goto(app.url)
    return page
  }

  let page = await reopen()
  await readyOffline(page)
  app.publish('due')
  await returnToForeground(page)
  await expect(proposal(page)).toBeVisible()

  for (let opening = 0; opening < 2; opening++) {
    page = await reopen()
    await expect(page).toHaveTitle('Comanda')
    await expect(proposal(page)).toBeVisible()
  }

  // The old version is still whole on the device.
  await context.setOffline(true)
  page = await reopen()
  await expect(page).toHaveTitle('Comanda')
  await expect(page.getByRole('heading', { name: 'Accedi a Comanda' })).toBeVisible()
  await context.setOffline(false)

  page = await reopen()
  await updateNow(page).click()
  await expect(page).toHaveTitle('Comanda due')

  app.publish('tre')
  page = await reopen()
  await expect(proposal(page)).toBeVisible()
  page = await reopen()
  await expect(page).toHaveTitle('Comanda due')
  await updateNow(page).click()
  await expect(page).toHaveTitle('Comanda tre')
})

for (const [failure, path] of [
  ['no connection', '/sw.js'],
  ['a failed download', '/index.html'],
] as const) {
  updateTest(`with ${failure} the update explains what to do and is not applied later`, async ({ page, app }) => {
    await page.goto(app.url)
    await readyOffline(page)
    if (path === '/index.html') app.breakPaths(path)
    app.publish('nuova')
    await returnToForeground(page)
    await expect(proposal(page)).toBeVisible()
    app.breakPaths(path)

    await updateNow(page).click()
    await expect(page.getByRole('alert')).toContainText('Controlla la connessione e riprova')
    await expect(page).toHaveTitle('Comanda')

    // The approval is over: with the connection back, the new version is proposed again and not applied.
    app.breakPaths()
    await page.reload()
    await expect(proposal(page)).toBeVisible()
    await expect(page).toHaveTitle('Comanda')

    await updateNow(page).click()
    await expect(page).toHaveTitle('Comanda nuova')
  })
}

updateTest('an update asked while a refused one is still downloading is applied', async ({ page, app }) => {
  await page.goto(app.url)
  await readyOffline(page)
  app.publish('due')
  await returnToForeground(page)
  await expect(proposal(page)).toBeVisible()

  app.publish('tre')
  app.slowDown(1500)
  await returnToForeground(page)
  await expect
    .poll(() => page.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())?.installing))
    .toBe(true)
  // Long enough for the new worker to look for the consent and not find it.
  await page.waitForTimeout(500)
  await updateNow(page).click()
  await expect(page).toHaveTitle('Comanda tre')
})

updateTest('an update asked in one tab never reloads the other', async ({ page, context, app }) => {
  await page.goto(app.url)
  await readyOffline(page)
  app.publish('nuova')
  const other = await context.newPage()
  await other.goto(app.url)
  await expect(proposal(other)).toBeVisible()

  await updateNow(page).click()
  await expect(page).toHaveTitle('Comanda nuova')
  await expect(other).toHaveTitle('Comanda')
  await expect(proposal(other)).toBeVisible()

  let loads = 0
  other.on('load', () => loads++)
  await updateNow(other).click()
  await expect(other).toHaveTitle('Comanda nuova')
  await expect(proposal(other)).toBeHidden()
  expect(loads).toBe(1)
})

updateTest('without Web Locks the app installs, but no version is ever applied without consent', async ({ context, app }) => {
  app.alterWorker("Object.defineProperty(self.navigator, 'locks', { value: undefined });")
  let page = await context.newPage()
  await page.goto(app.url)
  await readyOffline(page)

  app.publish('nuova')
  await returnToForeground(page)
  await expect(proposal(page)).toBeVisible()

  await page.close()
  // With no page left, a waiting version would become active now.
  await new Promise((resolve) => setTimeout(resolve, 500))
  page = await context.newPage()
  await page.goto(app.url)
  await expect(page).toHaveTitle('Comanda')
  await expect(proposal(page)).toBeVisible()
})

updateTest('a version broken at startup is replaced by one published without the consent check', async ({ page, app }) => {
  const login = page.getByRole('heading', { name: 'Accedi a Comanda' })
  await page.goto(app.url)
  await readyOffline(page)
  await page.evaluate(() => localStorage.setItem('dati', 'intatti'))

  app.breakStartup(true)
  app.publish('rotta')
  await returnToForeground(page)
  await updateNow(page).click()
  await expect(page).toHaveTitle('Comanda rotta')
  await expect(login).toBeHidden()

  // The recovery written in CLAUDE.md: opening the app is enough, since nobody can approve anything.
  app.breakStartup(false)
  app.replaceConsent("self.addEventListener('install', () => self.skipWaiting())")
  app.publish('riparata')
  await expect(async () => {
    await page.goto(app.url)
    await expect(page).toHaveTitle('Comanda riparata', { timeout: 500 })
  }).toPass()
  await expect(login).toBeVisible()
  expect(await page.evaluate(() => localStorage.getItem('dati'))).toBe('intatti')
})

updateTest.describe('a page whose file is no longer on the device', () => {
  const link = (page: Page) => page.getByRole('link', { name: 'Prova lettura QR' })
  const trial = (page: Page) => page.getByRole('heading', { name: 'Prova QR' })

  /** Opens the app, then removes the file as an update from another tab does. Returns its path. */
  async function openWithoutTrial(page: Page, url: string) {
    await page.goto(url)
    await readyOffline(page)
    return page.evaluate(async () => {
      for (const name of await caches.keys()) {
        const cache = await caches.open(name)
        for (const request of await cache.keys()) {
          if (!request.url.includes('QrTrialView')) continue
          await cache.delete(request)
          return new URL(request.url).pathname
        }
      }
      throw new Error('The trial page is not in the precache')
    })
  }

  updateTest('is reached anyway, by reopening the app once', async ({ page, app }) => {
    app.missOnce(await openWithoutTrial(page, app.url))
    await link(page).click()
    await expect(trial(page)).toBeVisible()
    await expect(page).toHaveURL(/prova-qr$/)
  })

  updateTest('with no connection says what to do, and never keeps reloading', async ({ page, context, app }) => {
    await openWithoutTrial(page, app.url)
    await context.setOffline(true)
    let loads = 0
    page.on('load', () => loads++)

    await link(page).click()
    await expect(page.getByRole('alert')).toContainText('Collegati a internet')
    await page.waitForTimeout(1000)
    expect(loads).toBe(1)

    await context.setOffline(false)
    await page.getByRole('button', { name: 'Ricarica' }).click()
    await expect(trial(page)).toBeVisible()
  })
})

updateTest('without its file, the admin area does not offer a way back that leads nowhere', async ({ page, app }) => {
  await page.goto(app.url)
  await readyOffline(page)
  const [file] = await page.evaluate(async () => {
    const files: string[] = []
    for (const name of await caches.keys()) {
      const cache = await caches.open(name)
      for (const request of await cache.keys()) {
        if (!request.url.includes('AdminView')) continue
        await cache.delete(request)
        files.push(new URL(request.url).pathname)
      }
    }
    localStorage.setItem('comanda.user', JSON.stringify({ username: 'admin', role: 'admin' }))
    return files
  })
  app.breakPaths(file!, '/api/user')

  await page.goto(app.url)
  await expect(page.getByRole('alert')).toContainText('Collegati a internet')
  await expect(page.getByRole('link', { name: "Torna all'app" })).toBeHidden()

  app.breakPaths('/api/user')
  await page.getByRole('button', { name: 'Ricarica' }).click()
  await expect(page.getByRole('heading', { name: 'Listino' })).toBeVisible()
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

    // The choice is remembered on this device.
    await page.reload()
    await expect(page.getByRole('heading', { name: 'Accedi a Comanda' })).toBeVisible()
    await expect(guide(page)).toBeHidden()
  })

  test('the installed app opens without the guide', async ({ page }) => {
    await openedFrom(page, true)
    await page.goto('/')

    await expect(page.getByRole('heading', { name: 'Accedi a Comanda' })).toBeVisible()
    await expect(guide(page)).toBeHidden()
  })
})
