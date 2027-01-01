import { expect, test, type Page } from '@playwright/test'
import { closeOtherDevices, openAdmin } from './admin'
import { cards, openCashier, openOperator, order, tile, unique } from './cashier'
import { openKitchen } from './kitchen'
import { login } from './login'
import { syncNow } from './offline'

test.afterEach(closeOtherDevices)

const bar = (page: Page) => page.getByRole('region', { name: 'Sincronizzazione' })
const state = (page: Page) => bar(page).getByRole('paragraph').first()
const queued = (page: Page, count: number) => expect(bar(page)).toContainText(`Operazioni in coda: ${count}`, { timeout: 20_000 })
const leave = (page: Page) => page.getByRole('button', { name: 'Esci', exact: true }).first()
const title = (page: Page) => page.getByRole('heading', { name: 'Accedi a Comanda' })
const signIn = async (page: Page, username: string) => {
  await page.getByLabel('Nome utente').fill(username)
  await page.getByLabel('Password').fill(process.env.E2E_PASSWORD!)
  await page.getByRole('button', { name: 'Accedi' }).click()
}

/** Scenario 4. The server saves what it receives, and its answer never gets back. Tells how many times that has happened. */
async function loseAnswers(page: Page) {
  const lost = { count: 0 }
  await page.route('**/api/sync', async (route) => {
    const { operations = [] } = route.request().postDataJSON() as { operations?: object[] }
    if (operations.length === 0) return route.fallback()
    expect((await route.fetch()).status()).toBe(200)
    lost.count++
    await route.abort()
  })
  return lost
}

test('when the answer is lost after saving, orders, loads and states are sent again and count once', async ({ page, browser }) => {
  const product = unique('Salamella')
  const customer = unique('Persa')
  await (await openAdmin(browser)).addProduct(product, 550, { initial_quantity: 30 })
  await openCashier(page)

  const ofCashier = await loseAnswers(page)
  await order(page, product, customer)
  await expect.poll(() => ofCashier.count, { timeout: 15_000 }).toBeGreaterThan(1)
  await queued(page, 1)
  const operator = await openOperator(browser)
  await expect(cards(operator, customer)).toHaveCount(1)

  const ofOperator = await loseAnswers(operator)
  await operator.getByRole('button', { name: 'Scorte' }).click()
  const stock = operator.getByRole('dialog', { name: 'Scorte' })
  await stock.getByRole('button', { name: product }).click()
  await stock.getByRole('button', { name: 'Carica 10', exact: true }).click()
  await expect(stock.locator('[data-quantity]')).toHaveText('39 pz')
  await expect.poll(() => ofOperator.count, { timeout: 15_000 }).toBeGreaterThan(1)

  await page.unroute('**/api/sync')
  await operator.unroute('**/api/sync')
  await Promise.all([syncNow(page), syncNow(operator)])
  await queued(page, 0)
  await expect(tile(page, product)).toContainText('39 pz', { timeout: 10_000 })
  await expect(stock.locator('[data-quantity]')).toHaveText('39 pz')
  await operator.keyboard.press('Escape')
  await queued(operator, 0)
  await expect(cards(operator, customer)).toHaveCount(1)
  await expect(bar(page)).not.toContainText('rifiutate')
})

test('with the session expired the orders wait, only who made them can enter, and then they leave', async ({ page, context, browser }) => {
  const product = unique('Panino')
  const customers = [unique('Anna'), unique('Bruno')]
  await (await openAdmin(browser)).addProduct(product, 500)
  await openCashier(page)
  await queued(page, 0)

  await context.clearCookies()
  await expect(state(page)).toHaveText('Accesso scaduto')
  for (const customer of customers) await order(page, product, customer)
  await queued(page, 2)
  await bar(page).getByRole('button', { name: 'Cosa fare?' }).click()
  await page.getByRole('button', { name: 'Accedi di nuovo' }).click()

  const waiting = page.getByRole('status').filter({ hasText: 'Su questo dispositivo ci sono 2 operazioni da inviare: può entrare solo «cashier».' })
  await expect(waiting).toBeVisible()
  for (const other of ['operator', 'admin']) {
    await signIn(page, other)
    await expect(page.getByRole('alert')).toContainText('può entrare solo «cashier»')
    await expect(title(page)).toBeVisible()
    expect((await page.request.get('/api/user', { headers: { Accept: 'application/json', Referer: page.url() } })).status()).toBe(401)
  }
  // Closed and opened again, it still says so.
  await page.reload()
  await expect(waiting).toBeVisible()

  await signIn(page, ' CASHIER')
  await queued(page, 0)
  await expect(state(page)).toHaveText('Online')
  const operator = await openOperator(browser)
  for (const customer of customers) await expect(cards(operator, customer)).toHaveCount(1)
})

for (const [device, viewport] of Object.entries({ iPad: { width: 1080, height: 810 }, iPhone: { width: 390, height: 844 } })) {
  test(`on ${device} nobody signs out while something is still to be sent, and then they can`, async ({ page }) => {
    await page.setViewportSize(viewport)
    const kitchen = await openKitchen(page, [], { stock: [{ name: 'Salamella' }], role: 'cashier' })
    await expect(state(page)).toHaveText('Online')
    kitchen.offline = true
    await order(page, 'Salamella', 'Anna')
    await expect(state(page)).toHaveText('Offline')

    await leave(page).click()
    const window = page.getByRole('dialog', { name: 'Non puoi ancora uscire' })
    await expect(window).toContainText("C'è 1 operazione non ancora inviata.")
    await expect(window).toContainText('controlla la connessione')
    await expect(window.getByRole('button', { name: 'Esci' })).toHaveCount(0)
    await window.getByRole('button', { name: 'Chiudi' }).first().click()
    await order(page, 'Salamella', 'Bruno')

    await leave(page).click()
    await expect(window).toContainText('Ci sono 2 operazioni non ancora inviate.')
    kitchen.offline = false
    const ready = page.getByRole('dialog', { name: 'Uscire?' })
    await expect(ready).toContainText('È tutto inviato', { timeout: 20_000 })
    await ready.getByRole('button', { name: 'Esci' }).click()
    await expect(title(page)).toBeVisible()
    await expect(page.getByRole('status')).toHaveCount(0)
  })
}

test('what the server refuses is told in clear words, tried again with a tap, and does not keep anybody in', async ({ page }) => {
  const kitchen = await openKitchen(page, [], { stock: [{ name: 'Salamella' }], role: 'cashier' })
  await expect(state(page)).toHaveText('Online')
  kitchen.refuse = true
  const number = await order(page, 'Salamella', 'Anna')
  await bar(page).getByRole('button', { name: 'Operazioni rifiutate: 1' }).click()
  const window = page.getByRole('dialog', { name: 'Operazioni rifiutate' })
  await expect(window.getByRole('listitem')).toContainText(`Ordine n. ${number}, Anna`)
  await expect(window.getByRole('listitem')).toContainText('Il server non la riconosce')
  await window.getByRole('button', { name: 'Riprova' }).click()
  await expect(window).toContainText("Rifiutate di nuovo: non eliminare l'app")
  await window.getByRole('button', { name: 'Chiudi' }).first().click()

  await leave(page).click()
  const leaving = page.getByRole('dialog', { name: 'Uscire?' })
  await expect(leaving).toContainText("C'è 1 operazione rifiutata dal server. Resta salvata su questo dispositivo")
  await leaving.getByRole('button', { name: 'Resta' }).click()

  kitchen.refuse = false
  await bar(page).getByRole('button', { name: 'Operazioni rifiutate: 1' }).click()
  await window.getByRole('button', { name: 'Riprova' }).click()
  await expect(page.getByRole('dialog')).toContainText('Il server le ha accettate.')
  await page.keyboard.press('Escape')
  await expect(bar(page)).not.toContainText('rifiutate')
  expect(kitchen.sent.filter(({ type }) => type === 'order.create')).toHaveLength(3)
})

test('if the local data does not open, whoever wants to sign out is told why they cannot', async ({ page }) => {
  await page.addInitScript(() => {
    IDBFactory.prototype.open = () => {
      throw new DOMException('Broken', 'UnknownError')
    }
  })
  await login(page, 'cashier')
  await leave(page).click()
  await expect(page.getByRole('dialog', { name: 'Non puoi ancora uscire' })).toContainText('senza mai eliminarla')
})

test('who cannot try again what was refused is told who has to enter', async ({ page }) => {
  const kitchen = await openKitchen(page, [], { stock: [{ name: 'Salamella', quantity: 10 }], role: 'operator' })
  await expect(state(page)).toHaveText('Online')
  kitchen.refuse = true
  await page.getByRole('button', { name: 'Scorte', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Salamella' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Carica 10', exact: true }).click()
  await expect(page.getByText('Operazioni rifiutate: 1')).toBeAttached()
  await page.keyboard.press('Escape')

  // The window is there from the start: a second tap on «Esci» must not go through it.
  const inert = page.evaluate(() => new Promise<boolean>((resolve) => {
    new MutationObserver((_, observer) => {
      const button = [...document.querySelectorAll('[role=dialog] button')].find((item) => item.textContent!.includes('Esci lo stesso'))
      if (!button) return
      observer.disconnect()
      resolve(!!button.closest('[inert]'))
    }).observe(document.body, { subtree: true, childList: true })
  }))
  await leave(page).click()
  expect(await inert).toBe(true)
  await page.getByRole('button', { name: 'Esci lo stesso' }).click()
  await expect(title(page)).toBeVisible()

  await signIn(page, 'cashier')
  await bar(page).getByRole('button', { name: 'Operazioni rifiutate: 1' }).click()
  const window = page.getByRole('dialog', { name: 'Operazioni rifiutate' })
  await expect(window).toContainText('Per riprovare deve entrare un utente «Operatore»')
  await expect(window).not.toContainText('«Riprova»')
  await expect(window.getByRole('button', { name: 'Riprova' })).toHaveCount(0)
  await page.keyboard.press('Escape')

  // With one of each role, only that of who is signed in is sent again: it is clear which one is accepted and which one stays.
  const number = await order(page, 'Salamella', 'Anna')
  await bar(page).getByRole('button', { name: 'Operazioni rifiutate: 2' }).click()
  await expect(window.getByRole('listitem')).toHaveCount(2)
  await expect(window).toContainText('Per riprovare anche le altre deve entrare un utente «Operatore»')
  kitchen.refuse = false
  await window.getByRole('button', { name: 'Riprova' }).click()
  await expect(window).toContainText('Il server ha accettato quelle di «Cassa».')
  await expect(window).toContainText('Queste invece restano rifiutate')
  await expect(window).not.toContainText('non le ha accettate')
  await expect(window).not.toContainText('Il server le ha accettate')
  await expect(window.getByRole('listitem')).toHaveCount(1)
  await expect(window.getByRole('listitem')).toContainText('Carico di Salamella')
  await expect(window).not.toContainText(`Ordine n. ${number}`)
})
