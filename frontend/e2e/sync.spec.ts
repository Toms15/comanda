import { expect, test, type Page, type Route } from '@playwright/test'
import { closeOtherDevices, openAdmin } from './admin'
import { login } from './login'

test.afterEach(closeOtherDevices)

const bar = (page: Page) => page.getByRole('region', { name: 'Sincronizzazione' })
/** The visible state, not the text for screen readers. */
const state = (page: Page) => bar(page).getByRole('paragraph').first()
const priceOf = (page: Page, product: string) => page.getByRole('button', { name: product }).getByRole('strong')
const syncRequests = '**/api/sync'

test('a price changed by the admin reaches the cashier within 5 seconds', async ({ page, browser }) => {
  const admin = await openAdmin(browser)
  const change = await admin.addProduct('Tramezzino', 250)
  await login(page, 'cashier')
  await expect(priceOf(page, 'Tramezzino')).toHaveText('2,50 €')

  await change({ price_cents: 320 })
  await expect(priceOf(page, 'Tramezzino')).toHaveText('3,20 €', { timeout: 5000 })

  await change({ active: false })
  await expect(page.getByRole('button', { name: 'Tramezzino' })).toBeHidden({ timeout: 5000 })
})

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

for (const [device, viewport] of Object.entries({ iPad: { width: 1080, height: 810 }, iPhone: { width: 390, height: 844 } })) {
  test(`on ${device} no state of the sync moves the products`, async ({ page, browser }) => {
    test.slow()
    await page.setViewportSize(viewport)
    const product = `Crostino ${device}`
    await (await openAdmin(browser)).addProduct(product, 200)
    await login(page, 'cashier')
    await expect(state(page)).toHaveText('Online')
    const item = page.getByRole('button', { name: product })
    // From the top of the page, wherever it is scrolled.
    const place = () => item.evaluate((element) => element.getBoundingClientRect().top + scrollY)
    const usual = await place()

    let answer: (route: Route) => unknown = () => {}
    await page.route(syncRequests, (route) => answer(route))
    const states: [string, (route: Route) => unknown, RegExp | null][] = [
      ['Offline', (route) => route.abort(), /controlla la connessione/],
      ['Non sincronizzato', (route) => route.fulfill({ status: 500 }), /Il server ha un problema/],
      ['Non sincronizzato', (route) => route.fulfill({ body: '<h1>Accedi al Wi-Fi</h1>' }), /non capisce i dati/],
      ['Accesso scaduto', (route) => route.fulfill({ status: 401 }), /accedi di nuovo/],
    ]
    for (const [label, reply, advice] of states) {
      answer = reply
      // Starts over, which also shows the first state.
      await page.reload()
      await expect(state(page)).toHaveText(label)
      expect(await place(), label).toBe(usual)
      await bar(page).getByRole('button', { name: 'Cosa fare?' }).click()
      await expect(page.getByRole('dialog', { name: label })).toContainText(advice!)
      await page.keyboard.press('Escape')
    }
    // An order refused by the server is said in every state, and stays on the device.
    answer = async (route) => {
      const { cursor, operations = [] } = route.request().postDataJSON() as { cursor: number; operations?: { id: string }[] }
      const refused = operations.map(({ id }) => ({ id, reason: 'invalid' }))
      await route.fulfill({ json: { accepted: [], refused, entries: [], cursor, more: false } })
    }
    await page.reload()
    await expect(state(page)).toHaveText('Online')
    await item.click()
    await page.getByLabel('Nome del cliente').fill('Mario')
    await page.getByRole('button', { name: 'Conferma ordine' }).click()
    await page.getByRole('button', { name: 'Nuovo ordine' }).click()
    await bar(page).getByRole('button', { name: 'Operazioni rifiutate: 1' }).click()
    await expect(page.getByRole('dialog', { name: 'Operazioni rifiutate' })).toContainText("non eliminare l'app")
    await page.keyboard.press('Escape')
    expect(await place(), 'refused').toBe(usual)
    // Never answered.
    answer = () => {}
    await page.reload()
    await expect(state(page)).toHaveText('Connessione in corso…')
    await expect(item).toBeVisible()
    expect(await place(), 'waiting').toBe(usual)
  })
}

test('an expired session keeps the price list and asks to sign in only when the user wants', async ({ page, context, browser }) => {
  await (await openAdmin(browser)).addProduct('Focaccia', 400)
  await login(page, 'cashier')
  await expect(priceOf(page, 'Focaccia')).toHaveText('4,00 €')

  await context.clearCookies()
  await expect(state(page)).toHaveText('Accesso scaduto')
  await expect(priceOf(page, 'Focaccia')).toHaveText('4,00 €')

  await bar(page).getByRole('button', { name: 'Cosa fare?' }).click()
  await expect(page.getByRole('dialog', { name: 'Accesso scaduto' })).toContainText('I dati salvati restano qui')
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
  await other.getByRole('button', { name: 'Esci', exact: true }).click()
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

test('when the local data cannot be opened, the page says what to do and not to delete the app', async ({ page, browser }) => {
  for (const [role, device] of [['cashier', page], ['operator', await (await browser.newContext()).newPage()]] as const) {
    await device.addInitScript(() => {
      IDBFactory.prototype.open = () => {
        throw new DOMException('Broken', 'UnknownError')
      }
    })
    await login(device, role)
    await expect(device.getByRole('main').getByRole('alert')).toContainText("Chiudi l'app e riaprila, senza mai eliminarla")
  }
})

test('on the narrowest phone the time of the last sync is whole, even with its day', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  await login(page, 'cashier')
  await expect(state(page)).toHaveText('Online')
  await page.route(syncRequests, (route) => route.abort())
  await page.clock.setFixedTime(Date.now() + 86_400_000)
  await page.reload()

  const time = bar(page).getByText(/^\d\d\/\d\d, \d\d:\d\d$/)
  await expect(time).toBeInViewport({ ratio: 1 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
})
