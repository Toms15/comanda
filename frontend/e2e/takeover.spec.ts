import { expect, test, type Browser, type Page } from '@playwright/test'
import { closeOtherDevices, openAdmin } from './admin'
import { cards, cart, confirmation, confirmButton, nameField, tile, unique } from './cashier'
import { fakeDevice } from './device'
import { login, loginAsDevice } from './login'
import { readyOffline, syncNow } from './offline'

test.afterEach(closeOtherDevices)

const panel = (page: Page) => page.getByRole('heading', { name: /già attiv|sostituito/ })
const question = (page: Page) => page.getByRole('dialog', { name: 'Lavorare da questo dispositivo?' })
const number = async (page: Page) => Number(/\d+/.exec((await cart(page).getByRole('button', { name: /Foglietto/ }).textContent())!)![0])

async function takeOver(page: Page) {
  await page.getByRole('button', { name: /^(Usa questo dispositivo|Torna a lavorare qui)…$/ }).click()
  await question(page).getByRole('button', { name: 'Subentra' }).click()
}

/** Enters as a device that says who it is, and takes the place of whoever was there before this test. */
async function openDevice(browser: Browser, role: 'cashier' | 'operator', { working = true } = {}) {
  const page = await (await browser.newContext()).newPage()
  await fakeDevice(page)
  await loginAsDevice(page, role)
  const ready = role === 'cashier' ? cart(page) : page.getByRole('button', { name: 'Scorte' })
  await expect(panel(page).or(ready).first()).toBeVisible()
  if (working) {
    if (await panel(page).isVisible()) await takeOver(page)
    await expect(ready).toBeVisible()
  }
  await expect(page.locator('main [inert]')).toHaveCount(0)
  return page
}
async function sell(page: Page, product: string, customer: string) {
  await tile(page, product).click()
  await nameField(page).fill(customer)
  await confirmButton(page).click()
  await expect(confirmation(page)).toContainText(customer)
  await page.getByRole('button', { name: 'Nuovo ordine' }).click()
}
/** The list shows 30 orders at a time, and the other tests leave many more. */
const search = (page: Page) => page.getByLabel('Cerca un ordine per numero o nome')
const show = (page: Page) => page.getByRole('button', { name: /^Ordini/ }).click()

test('another device takes the place of the cashier: nothing paid is lost, and the old one stops', async ({ browser }) => {
  test.setTimeout(60_000)
  const product = unique('Salamella')
  await (await openAdmin(browser)).addProduct(product, 550)
  const old = await openDevice(browser, 'cashier')
  const [first, late, unconfirmed, after] = ['Zoë', 'Ugo', 'Ada', 'Ivo'].map(unique) as [string, string, string, string]
  await expect(tile(old, product)).toBeVisible({ timeout: 10_000 })
  const start = await number(old)
  await sell(old, product, first)
  await expect(old.getByText('Operazioni in coda: 0')).toBeVisible()
  await readyOffline(old)
  await old.context().setOffline(true)
  await sell(old, product, late)
  await tile(old, product).click()
  await nameField(old).fill(unconfirmed)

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
  await expect(panel(old)).toHaveText('Questo dispositivo è stato sostituito')
  await expect(cart(old)).toBeHidden()
  await expect(old.getByRole('region', { name: 'Ordine non confermato' })).toContainText(unconfirmed)
  await expect(old.getByRole('region', { name: 'Ordine non confermato' })).toContainText(product)
  await expect(old.getByText("Tutto ciò che hai confermato qui è arrivato al server: prima di uscire rifai l'ordine qui sotto.")).toBeVisible()
  await show(next)
  for (const customer of [first, late, after]) {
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
  expect(await number(old)).toBe(start + 2)
  await syncNow(next)
  await expect(panel(next)).toHaveText('Questo dispositivo è stato sostituito')
})

test('the last order stays on the screen of the device that was replaced, with its change', async ({ browser }) => {
  const product = unique('Piadina')
  await (await openAdmin(browser)).addProduct(product, 550)
  const old = await openDevice(browser, 'cashier')
  await expect(tile(old, product)).toBeVisible({ timeout: 10_000 })
  const customer = unique('Ugo')
  await tile(old, product).click()
  await nameField(old).fill(customer)
  await confirmButton(old).click()
  await expect(confirmation(old)).toContainText(customer)
  await openDevice(browser, 'cashier')

  await syncNow(old)
  await expect(old.getByRole('button', { name: 'Ordini' })).toBeDisabled()
  await expect(confirmation(old)).toContainText(customer)
  await old.getByRole('button', { name: 'Nuovo ordine' }).click()
  await expect(panel(old)).toHaveText('Questo dispositivo è stato sostituito')
  await expect(old.getByRole('region', { name: 'Ordine non confermato' })).toBeHidden()
})

test('the operator who was replaced neither receives nor signals the orders', async ({ browser }) => {
  const product = unique('Crescentina')
  await (await openAdmin(browser)).addProduct(product, 550)
  const cashier = await openDevice(browser, 'cashier')
  const old = await openDevice(browser, 'operator')
  await old.getByRole('button', { name: /Inizia servizio/ }).filter({ visible: true }).click()
  await expect(old.getByRole('button', { name: /In servizio/ }).filter({ visible: true })).toBeVisible()
  const next = await openDevice(browser, 'operator')
  await syncNow(old)
  await expect(panel(old)).toHaveText('Questo dispositivo è stato sostituito')
  await next.context().setOffline(true)

  const customer = unique('Ugo')
  await expect(tile(cashier, product)).toBeVisible({ timeout: 10_000 })
  await sell(cashier, product, customer)
  await expect(cashier.getByText('Operazioni in coda: 0')).toBeVisible()
  await syncNow(old)
  await show(cashier)
  await search(cashier).fill(customer)
  const mine = cashier.getByRole('listitem').filter({ hasText: customer })
  await expect(mine).toContainText('Sul server')
  await expect(old.getByText(customer)).toHaveCount(0)
  await next.context().setOffline(false)
  await syncNow(next)
  await expect(cards(next, customer)).toBeVisible()
  await expect(mine).toContainText('Ricevuto', { timeout: 10_000 })
})

test('who counts is told that a replaced cashier may still have something to send, until the admin stops waiting', async ({ browser }) => {
  test.setTimeout(60_000)
  const product = unique('Gnocco')
  await (await openAdmin(browser)).addProduct(product, 550, { initial_quantity: 20 })
  const old = await openDevice(browser, 'cashier')
  await expect(tile(old, product)).toBeVisible({ timeout: 10_000 })
  await readyOffline(old)
  await old.context().setOffline(true)
  await sell(old, product, unique('Ugo'))
  const next = await openDevice(browser, 'cashier')
  const closeOrReopen = async (name: RegExp, confirm: RegExp) => {
    await next.getByRole('button', { name }).click()
    await next.getByRole('dialog').getByRole('button', { name: confirm }).click()
  }
  await show(next)
  await closeOrReopen(/^Chiudi serata…$/, /^Chiudi (serata|lo stesso)$/)
  await expect(next.getByRole('heading', { name: 'Apri una nuova serata' })).toBeVisible()

  const operator = await openDevice(browser, 'operator')
  const stock = operator.getByRole('dialog', { name: 'Scorte' })
  await operator.getByRole('button', { name: 'Scorte' }).click()
  await stock.getByRole('button', { name: product }).click()
  await stock.getByRole('button', { name: 'Conta i pezzi' }).click({ timeout: 10_000 })
  const warning = /La cassa sostituita alle \d\d:\d\d può avere ordini o annullamenti non ancora arrivati: si è collegata l'ultima volta alle \d\d:\d\d/
  await expect(operator.getByRole('dialog', { name: /^Conta i pezzi/ })).toContainText(warning, { timeout: 10_000 })

  const admin = await (await browser.newContext()).newPage()
  await login(admin, 'admin')
  await admin.getByRole('button', { name: 'Conta i pezzi' }).click()
  const counting = admin.getByRole('dialog', { name: 'Conta i pezzi' })
  await counting.getByLabel('Prodotto').selectOption({ label: product })
  await expect(counting).toContainText(warning)
  // Also those of the tests before.
  while ((await counting.getByRole('button', { name: /^Non aspettare più/ }).count()) > 0) {
    const before = await counting.getByRole('button', { name: /^Non aspettare più/ }).count()
    await counting.getByRole('button', { name: /^Non aspettare più/ }).first().click()
    await expect(counting.getByRole('button', { name: /^Non aspettare più/ })).toHaveCount(before - 1)
  }
  await expect(counting).not.toContainText('sostituita')
  await syncNow(operator)
  await expect(operator.getByRole('dialog', { name: /^Conta i pezzi/ })).not.toContainText('sostituita')
  await operator.getByRole('dialog', { name: /^Conta i pezzi/ }).getByRole('button', { name: 'Annulla' }).click()

  // The sale that had been left behind still adds up.
  await old.context().setOffline(false)
  await syncNow(old)
  await expect(panel(old)).toBeVisible()
  await expect(stock.locator('[data-quantity]')).toHaveText('19 pz', { timeout: 10_000 })
  await closeOrReopen(/^Riapri l'ultima serata…$/, /^Riapri serata$/)
  await expect(cart(next)).toBeVisible()
  await expect(next.getByText('Operazioni in coda: 0')).toBeVisible()
})
