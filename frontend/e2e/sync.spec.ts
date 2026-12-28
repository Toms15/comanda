import { expect, test, type Browser, type Page, type Route } from '@playwright/test'
import { login } from './login'

const bar = (page: Page) => page.getByRole('region', { name: 'Sincronizzazione' })
/** The visible state, not the text for screen readers. */
const state = (page: Page) => bar(page).getByRole('paragraph').first()
const priceOf = (page: Page, product: string) => page.getByRole('listitem').filter({ hasText: product }).getByRole('strong')
const syncRequests = '**/api/sync'

/** Changes the price list as the admin's device does, from a session of its own. */
async function openAdmin(browser: Browser) {
  const context = await browser.newContext()
  const page = await context.newPage()
  await login(page, 'admin')
  await expect(page.getByRole('heading', { name: 'Listino' })).toBeVisible()

  const send = async (method: string, path: string, data: unknown) => {
    const token = (await context.cookies()).find(({ name }) => name === 'XSRF-TOKEN')!.value
    const response = await page.request.fetch(`/api/admin/${path}`, {
      method,
      data,
      headers: { Accept: 'application/json', Referer: page.url(), 'X-XSRF-TOKEN': decodeURIComponent(token) },
    })
    expect(response.status()).toBe(200)
    return (await response.json()).categories as { id: number; name: string; products: { id: number; name: string }[] }[]
  }
  return {
    /** Adds a category with one product, and returns how to change that product. */
    async addProduct(name: string, price_cents: number) {
      const group = `Categoria ${name}`
      const find = (list: Awaited<ReturnType<typeof send>>) => list.find((category) => category.name === group)!
      const category_id = find(await send('POST', 'categories', { name: group })).id
      const { id } = find(await send('POST', 'products', { category_id, name, price_cents })).products[0]!
      return (fields: Record<string, unknown>) => send('PATCH', `products/${id}`, fields)
    },
  }
}

for (const role of ['cashier', 'operator']) {
  test(`a price changed by the admin reaches the ${role} within 5 seconds`, async ({ page, browser }) => {
    const admin = await openAdmin(browser)
    const change = await admin.addProduct(`Tramezzino ${role}`, 250)
    await login(page, role)
    await expect(priceOf(page, `Tramezzino ${role}`)).toHaveText('2,50 €')

    await change({ price_cents: 320 })
    await expect(priceOf(page, `Tramezzino ${role}`)).toHaveText('3,20 €', { timeout: 5000 })

    await change({ active: false })
    await expect(page.getByText(`Tramezzino ${role}`, { exact: true })).toBeHidden({ timeout: 5000 })
  })
}

test('the price list is still there after reloading offline', async ({ page, context, browser }) => {
  await (await openAdmin(browser)).addProduct('Piadina', 600)
  await login(page, 'cashier')
  await expect(priceOf(page, 'Piadina')).toHaveText('6,00 €')
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller?.state)).toBe('activated')

  await context.setOffline(true)
  await page.reload()

  await expect(priceOf(page, 'Piadina')).toHaveText('6,00 €')
  await expect(state(page)).toHaveText('Offline')
  await expect(bar(page)).toContainText(/Ultima sincronizzazione: \d\d:\d\d/)
  await expect(bar(page)).toContainText('Operazioni in coda: 0')
})

test('the status bar tells the truth when the server disappears and comes back', async ({ page }) => {
  await login(page, 'cashier')
  await expect(state(page)).toHaveText('Online')

  await page.route(syncRequests, (route) => route.abort())
  await expect(state(page)).toHaveText('Offline')
  await expect(bar(page).getByRole('status')).toContainText('Il server non risponde')
  expect(await page.evaluate(() => navigator.onLine)).toBe(true)

  await page.unroute(syncRequests)
  await page.route(syncRequests, (route) => route.fulfill({ contentType: 'text/html', body: '<h1>Accedi al Wi-Fi</h1>' }))
  await expect(state(page)).toHaveText('Non sincronizzato', { timeout: 20_000 })

  await page.unroute(syncRequests)
  await expect(state(page)).toHaveText('Online', { timeout: 20_000 })
})

test('an expired session keeps the price list and asks to sign in only when the user wants', async ({ page, context, browser }) => {
  await (await openAdmin(browser)).addProduct('Focaccia', 400)
  await login(page, 'cashier')
  await expect(priceOf(page, 'Focaccia')).toHaveText('4,00 €')

  await context.clearCookies()
  await expect(state(page)).toHaveText('Accesso scaduto')
  await expect(priceOf(page, 'Focaccia')).toHaveText('4,00 €')

  await page.getByRole('button', { name: 'Accedi di nuovo' }).click()
  await page.getByLabel('Nome utente').fill('cashier')
  await page.getByLabel('Password').fill(process.env.E2E_PASSWORD!)
  await page.getByRole('button', { name: 'Accedi' }).click()
  await expect(state(page)).toHaveText('Online')
})

test('with a server restored from a backup the price list is received again', async ({ page, browser }) => {
  await (await openAdmin(browser)).addProduct('Crescione', 500)
  await login(page, 'cashier')
  await expect(priceOf(page, 'Crescione')).toHaveText('5,00 €')

  // The device is ahead of the log, as if the server had gone back in time.
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const opening = indexedDB.open('comanda')
        opening.onerror = () => reject(opening.error)
        opening.onsuccess = () => {
          const saving = opening.result.transaction(['meta', 'products'], 'readwrite')
          saving.objectStore('meta').put({ cursor: 1_000_000, syncedAt: 0 }, 'sync')
          saving.objectStore('products').clear()
          saving.oncomplete = () => (opening.result.close(), resolve())
        }
      }),
  )
  await page.reload()

  await expect(priceOf(page, 'Crescione')).toHaveText('5,00 €')
  await expect(state(page)).toHaveText('Online')
  await expect(bar(page)).toContainText(/Ultima sincronizzazione: \d\d:\d\d/)
})

test('when another tab signs in as admin, this one follows and stops syncing', async ({ page, context }) => {
  await login(page, 'cashier')
  await expect(state(page)).toHaveText('Online')
  const other = await context.newPage()
  await other.goto('/')
  await other.getByRole('button', { name: 'Esci' }).click()
  await expect(page.getByRole('heading', { name: 'Accedi a Comanda' })).toBeVisible()
  await login(other, 'admin')
  await expect(page.getByRole('heading', { name: 'Admin' })).toBeVisible()

  const requests: string[] = []
  page.on('request', (request) => requests.push(new URL(request.url()).pathname))
  await page.waitForTimeout(3500)
  expect(requests).not.toContain('/api/sync')
})

test('two tabs never sync at the same time, and both stay up to date', async ({ page, context, browser }) => {
  const change = await (await openAdmin(browser)).addProduct('Arancino', 300)
  await login(page, 'cashier')
  await expect(state(page)).toHaveText('Online')
  const other = await context.newPage()
  await other.goto('/')
  await expect(state(other)).toHaveText('Online')

  const held: Route[] = []
  await context.route(syncRequests, (route) => void held.push(route))
  await expect.poll(() => held.length).toBe(1)
  // The other tab tries at once, as when it comes back to the foreground, and has to wait for its turn.
  const waiting = held[0]!.request().frame().page() === page ? other : page
  await waiting.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await page.waitForTimeout(700)
  expect(held).toHaveLength(1)

  await held[0]!.continue()
  await expect.poll(() => held.length).toBe(2)
  expect(held[1]!.request().frame().page()).toBe(waiting)
  await held[1]!.continue()
  await context.unroute(syncRequests)

  await change({ price_cents: 350 })
  await Promise.all([page, other].map((tab) => expect(priceOf(tab, 'Arancino')).toHaveText('3,50 €')))
})

test('a frozen tab that keeps the turn does not stop the others for good', async ({ page, context }) => {
  await login(page, 'cashier')
  await expect(state(page)).toHaveText('Online')
  await page.close()

  const frozen = await context.newPage()
  await frozen.goto('/icons/icon.svg')
  await frozen.evaluate(
    () => new Promise<void>((held) => void navigator.locks.request('comanda.sync', () => (held(), new Promise(() => {})))),
  )
  const alive = await context.newPage()
  await alive.clock.install()
  await alive.goto('/')
  await expect(state(alive)).toHaveText('Connessione in corso…')
  await alive.clock.runFor(31_000)
  await expect(state(alive)).toHaveText('Online')
})
