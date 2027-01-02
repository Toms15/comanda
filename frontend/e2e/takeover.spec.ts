import { expect, test, type Page } from '@playwright/test'
import { closeOtherDevices, openAdmin } from './admin'
import { fakeCamera, frame } from './camera'
import { cart, nameField, tile, unique } from './cashier'
import { enter, openDevice, panel, question, sell, takeOver } from './devices'
import { loginAsDevice } from './login'
import { readyOffline, syncNow } from './offline'

// The whole takeover, with the real server. What a device does once it knows is in `seat.spec.ts`.

test.afterEach(closeOtherDevices)

const number = async (page: Page) => Number(/\d+/.exec((await cart(page).getByRole('button', { name: /Foglietto/ }).textContent())!)![0])
/** The list shows 30 orders at a time, and the other tests leave many more. */
const search = (page: Page) => page.getByLabel('Cerca un ordine per numero o nome')
const show = (page: Page) => page.getByRole('button', { name: /^Ordini/ }).click()

test('another device takes the place of the cashier: nothing paid is lost, and the old one stops', async ({ browser }) => {
  test.setTimeout(60_000)
  const product = unique('Salamella')
  await (await openAdmin(browser)).addProduct(product, 550)
  const old = await openDevice(browser, 'cashier')
  const [first, late, unconfirmed, after, fromTab, unconfirmedInTab] = ['Zoë', 'Ugo', 'Ada', 'Ivo', 'Eva', 'Leo'].map(unique) as [string, string, string, string, string, string]
  await expect(tile(old, product)).toBeVisible({ timeout: 10_000 })
  const start = await number(old)
  await sell(old, product, first)
  await expect(old.getByText('Operazioni in coda: 0')).toBeVisible()
  await readyOffline(old)
  await old.context().setOffline(true)
  await sell(old, product, late)
  await tile(old, product).click()
  await nameField(old).fill(unconfirmed)
  // Another tab of the same device has an order of its own.
  const tab = await old.context().newPage()
  await tab.goto('/')
  await sell(tab, product, fromTab)
  await tile(tab, product).click()
  await nameField(tab).fill(unconfirmedInTab)

  const next = await openDevice(browser, 'cashier', { working: false })
  await expect(panel(next)).toHaveText('La cassa è già attiva su un altro dispositivo')
  await expect(next.getByRole('button', { name: 'Ordini' })).toBeDisabled()
  await next.getByRole('button', { name: 'Usa questo dispositivo…' }).click()
  await expect(question(next)).toContainText("L'altro dispositivo")
  await expect(question(next)).toContainText('In quel momento non aveva operazioni da inviare, ma può averne fatte altre dopo.')
  await question(next).getByRole('button', { name: 'Annulla' }).click()
  await expect(panel(next)).toBeVisible()
  // Only the server can do it.
  await next.getByRole('button', { name: 'Usa questo dispositivo…' }).click()
  await next.context().setOffline(true)
  await syncNow(next)
  await expect(question(next)).toContainText('Serve la rete')
  await expect(question(next).getByRole('button', { name: 'Subentra' })).toBeDisabled()
  await next.context().setOffline(false)
  await syncNow(next)
  await question(next).getByRole('button', { name: 'Subentra' }).click()
  await expect(cart(next)).toBeVisible({ timeout: 10_000 })
  expect(await number(next)).toBe(start + 1)
  await sell(next, product, after)

  await old.context().setOffline(false)
  await syncNow(old)
  for (const [page, customer] of [[old, unconfirmed], [tab, unconfirmedInTab]] as const) {
    await expect(panel(page)).toHaveText('Questo dispositivo è stato sostituito')
    await expect(cart(page)).toBeHidden()
    await expect(page.getByRole('region', { name: 'Ordine non confermato' })).toContainText(customer)
    await expect(page.getByRole('region', { name: 'Ordine non confermato' })).toContainText(product)
    await expect(page.getByText("Tutto ciò che hai confermato qui è arrivato al server: prima di uscire rifai l'ordine qui sotto.")).toBeVisible()
  }
  await tab.close()
  await show(next)
  for (const customer of [first, late, fromTab, after]) {
    await search(next).fill(customer)
    await expect(next.getByRole('listitem').filter({ hasText: customer })).toHaveCount(1, { timeout: 10_000 })
  }

  // Still so after a restart and another sign in, until it takes its place again.
  await old.reload()
  await expect(panel(old)).toHaveText('Questo dispositivo è stato sostituito')
  await expect(old.getByText('Tutto ciò che hai confermato qui è arrivato al server: puoi uscire.')).toBeVisible()
  await old.getByRole('button', { name: 'Esci' }).click()
  await expect(old.getByRole('heading', { name: 'Accedi a Comanda' })).toBeVisible()
  await loginAsDevice(old, 'cashier')
  await expect(panel(old)).toHaveText('Questo dispositivo è stato sostituito')
  await expect(old.locator('main [inert]')).toHaveCount(0)
  await takeOver(old)
  await expect(cart(old)).toBeVisible({ timeout: 10_000 })
  expect(await number(old)).toBe(start + 3)
  await syncNow(next)
  await expect(panel(next)).toHaveText('Questo dispositivo è stato sostituito')
})

test('a load whose answers the cashier loses stays in the QR, although they go on asking, and they read it there', async ({ page, browser }) => {
  test.setTimeout(90_000)
  const product = unique('Arancina')
  await (await openAdmin(browser)).addProduct(product, 250, { initial_quantity: 2 })
  await fakeCamera(page)
  await enter(page, 'cashier')
  const operator = await openDevice(browser, 'operator')
  await expect(tile(page, product)).toContainText('2 pz', { timeout: 10_000 })
  await operator.getByRole('button', { name: 'Scorte' }).click()
  const stock = operator.getByRole('dialog', { name: 'Scorte', exact: true })
  await stock.getByRole('button', { name: product }).click()
  const forCashier = stock.getByRole('button', { name: /^QR per la cassa/ })
  // With the network nobody has to do anything: what the other tests have loaded is already there.
  await expect(forCashier).toHaveText(/0 prodotti/, { timeout: 20_000 })

  let asked = 0
  await page.route('**/api/sync', async (route) => {
    expect((await route.fetch()).status()).toBe(200)
    asked++
    await route.abort()
  })
  await stock.getByRole('button', { name: 'Carica 20', exact: true }).click()
  await expect(forCashier).toHaveText(/1 prodotto/)
  await expect(operator.getByText('Operazioni in coda: 0')).toBeVisible()
  for (let round = 0; round < 4; round++) {
    const before = asked
    await syncNow(page)
    await expect.poll(() => asked).toBeGreaterThan(before)
    await operator.waitForResponse('**/api/sync')
  }
  await expect(forCashier).toHaveText(/1 prodotto/)
  await expect(tile(page, product)).toContainText('2 pz')

  await forCashier.click()
  await page.getByRole('button', { name: /^Ordini/ }).click()
  await page.getByRole('button', { name: 'Scansiona QR' }).click()
  await frame(page, await operator.getByRole('img', { name: 'QR delle scorte' }).screenshot())
  await expect(page.getByRole('region', { name: 'Esito' })).toContainText(`${product}: 20 pezzi pronti`)
  await page.getByRole('dialog').getByRole('button', { name: 'Chiudi' }).first().click()
  await page.getByRole('button', { name: 'Vendita' }).click()
  await expect(tile(page, product)).toContainText('22 pz')
  await operator.getByRole('button', { name: 'Fatto', exact: true }).click()

  await page.unroute('**/api/sync')
  await syncNow(page)
  await expect(forCashier).toHaveText(/0 prodotti/, { timeout: 20_000 })
  await expect(page.getByText('Operazioni in coda: 0')).toBeVisible()
  await expect(tile(page, product)).toContainText('22 pz')
})
