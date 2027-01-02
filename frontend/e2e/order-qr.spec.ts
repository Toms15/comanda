import { expect, test, type Browser, type Page } from '@playwright/test'
import type { OrderCreate } from '../src/operations'
import { orderQrs } from '../src/order-qr'
import { closeOtherDevices, openAdmin } from './admin'
import { fakeCamera, frame, frameText, liveCameras } from './camera'
import { cards, confirmation, confirmButton, nameField, openCashier, stored, tile, unique } from './cashier'
import { fakeDevice, held, setHidden } from './device'
import { panel } from './devices'
import { exampleOrder } from './example-order'
import { openKitchen } from './kitchen'
import { login } from './login'
import { readyOffline, syncNow } from './offline'

test.afterEach(closeOtherDevices)

const scanButton = (page: Page) => page.getByRole('button', { name: 'Scansiona QR' })
const outcome = (page: Page) => page.getByRole('region', { name: 'Esito' })
/** In the header, whatever screen the cashier is on. */
const offer = (page: Page) => page.getByRole('button', { name: /^Mostra QR \d+ ordin[ei]$/ })
const qrWindow = (page: Page) => page.getByRole('dialog').filter({ has: page.getByRole('img', { name: /^QR dell'ordine/ }) })
const qr = (page: Page) => page.getByRole('img', { name: /^QR dell'ordine/ })
const close = (page: Page) => page.getByRole('dialog').getByRole('button', { name: 'Chiudi' }).first().click()

async function openScan(page: Page) {
  await scanButton(page).click()
  await expect(page.getByText('Inquadra il QR')).toBeVisible()
}
async function openOperatorWithCamera(browser: Browser) {
  const page = await (await browser.newContext()).newPage()
  await fakeCamera(page)
  await login(page, 'operator')
  await expect(scanButton(page)).toBeVisible()
  return page
}

// Scenario 3 of the spec.
for (const first of ['cashier', 'operator'] as const) {
  test(`an order read from the screen of the cashier without network is one order with its status, when the ${first} is back first`, async ({ page, browser }) => {
    test.setTimeout(60_000)
    const product = unique('Panzerotto')
    await (await openAdmin(browser)).addProduct(product, 400, { initial_quantity: 10 })
    await openCashier(page)
    const operator = await openOperatorWithCamera(browser)
    await expect(tile(page, product)).toContainText('10 pz', { timeout: 10_000 })
    await Promise.all([page, operator].map(readyOffline))
    await Promise.all([page, operator].map((device) => device.context().setOffline(true)))

    const customer = unique('Zoë 🍺')
    await tile(page, product).click()
    await nameField(page).fill(customer)
    await confirmButton(page).click()
    await expect(confirmation(page)).toContainText(customer)
    await confirmation(page).getByRole('button', { name: 'Mostra QR' }).click()
    await expect(qrWindow(page)).toContainText(customer)
    await openScan(operator)
    // Once the picture of the real screen, read by the real reader; once the text alone.
    if (first === 'cashier') await frame(operator, await qr(page).screenshot())
    else await frameText(operator, orderQrs((await stored(page, customer))[0] as unknown as OrderCreate)[0]!)
    await expect(outcome(operator)).toContainText('Importato')
    await expect(outcome(operator)).toContainText(customer)
    await close(operator)
    await cards(operator, customer).getByRole('button', { name: /^Inizia/ }).click()
    await expect(operator.getByText('Operazioni in coda: 3')).toBeVisible()

    const devices = first === 'cashier' ? [page, operator] : [operator, page]
    for (const device of devices) {
      await device.context().setOffline(false)
      await syncNow(device)
      await expect(device.getByText('Operazioni in coda: 0')).toBeVisible({ timeout: 20_000 })
    }
    await page.getByRole('dialog').getByRole('button', { name: 'Chiudi' }).click()
    await page.getByRole('button', { name: /^Ordini/ }).click()
    await page.getByLabel('Cerca un ordine per numero o nome').fill(customer)
    const row = page.getByRole('listitem').filter({ hasText: customer })
    await expect(row).toHaveCount(1)
    await expect(row).toContainText('In preparazione', { timeout: 10_000 })
    await expect(row).toContainText("Ricevuto dall'operatore")
    await expect(cards(operator, customer)).toHaveCount(1)
    await page.getByRole('button', { name: 'Vendita' }).click()
    await page.getByRole('button', { name: 'Nuovo ordine' }).click()
    await expect(tile(page, product)).toContainText('9 pz')
  })
}

test('an order not received in 15 seconds offers its QR, and nothing moves under the finger', async ({ page }) => {
  await page.clock.install()
  const kitchen = await openKitchen(page, [{ received: false }, {}], { stock: [{ name: 'Salamella' }], role: 'cashier' })
  await expect(tile(page, 'Salamella')).toBeVisible()
  await expect(page.getByText('Operatore collegato')).toBeVisible()
  const places = () => page.evaluate(() => [...document.querySelectorAll('main button, main input, header button')].filter((item) => !item.textContent?.includes('Mostra QR')).map((item) => JSON.stringify(item.getBoundingClientRect())))
  await page.waitForTimeout(300)
  const before = await places()
  await page.clock.runFor(10_000)
  await expect(offer(page)).toBeHidden()
  await page.clock.runFor(6000)
  await expect(offer(page)).toHaveText(/1 ordine/)
  expect(await places()).toEqual(before)

  await page.getByRole('button', { name: /^Ordini/ }).click()
  const row = page.getByRole('listitem').filter({ hasText: 'Cliente 1' })
  await expect(row).toContainText('Sul server: mostra QR')
  const height = (await row.boundingBox())!.height
  kitchen.receive('a0000000-0000-4000-8000-000000000001')
  await expect(row).toContainText("Ricevuto dall'operatore")
  expect((await row.boundingBox())!.height).toBe(height)
  await expect(offer(page)).toBeHidden()
  // Still there for any open order.
  await row.getByRole('button').click()
  await page.getByRole('dialog').getByRole('button', { name: 'Mostra QR' }).click()
  await expect(qrWindow(page)).toContainText('Cliente 1')
})

test('without network the QRs are offered at once, one order after the other, until each has been shown', async ({ page }) => {
  await fakeDevice(page)
  const kitchen = await openKitchen(page, [{}, { received: false }, { received: false, lines: Array.from({ length: 45 }, (_, index) => [`Panino con salsiccia ${index}`, 1]) }], {
    stock: [{ name: 'Salamella' }], role: 'cashier',
  })
  await expect(tile(page, 'Salamella')).toBeVisible()
  await expect(offer(page)).toBeHidden()
  kitchen.offline = true
  await expect(offer(page)).toHaveText(/2 ordini/)
  await offer(page).click()
  await expect(qrWindow(page)).toContainText('n. 2')
  await expect(qrWindow(page)).toContainText('Ordine 1 di 2 in attesa')
  await expect(qrWindow(page)).toContainText('Da qui non si sa se è stato letto')
  await expect.poll(() => held(page)).toBe(1)
  // Going through them, or closing, says nothing about them.
  await page.getByRole('button', { name: 'Ordine successivo' }).click()
  await expect(qrWindow(page)).toContainText('n. 3')
  await page.keyboard.press('Escape')
  await expect(offer(page)).toHaveText(/2 ordini/)

  await offer(page).click()
  await page.getByRole('button', { name: 'Fatto, prossimo ordine' }).click()
  await expect(qrWindow(page)).toContainText('n. 3')
  await expect(qrWindow(page)).toContainText('QR 1 di 2: vanno letti tutti')
  await page.getByRole('button', { name: 'Prossimo QR (2 di 2)' }).click()
  await expect(page.getByRole('img', { name: "QR dell'ordine n. 3, parte 2 di 2" })).toBeVisible()
  await page.getByRole('button', { name: 'Fatto', exact: true }).click()
  await expect(qrWindow(page)).toBeHidden()
  await expect(offer(page)).toBeHidden()
  await page.getByRole('button', { name: /^Ordini/ }).click()
  await expect(page.getByText('Sul server: QR mostrato')).toHaveCount(2)
})

test('the operator reads good and bad QRs, and the camera is on only while it looks', async ({ page }) => {
  await fakeCamera(page)
  const kitchen = await openKitchen(page, [{}], { stock: [{ name: 'Salamella' }] })
  await openScan(page)
  expect(await liveCameras(page)).toBe(1)

  await frameText(page, 'https://example.com/<b>ciao</b>')
  await expect(outcome(page)).toContainText('Non è un ordine')
  await expect(page.getByRole('dialog')).not.toContainText('example.com')
  expect(await liveCameras(page)).toBe(0)

  const again = page.getByRole('button', { name: /^Scansiona (di nuovo|il prossimo)$/ })
  await again.click()
  await expect(page.getByText('Questo QR è già stato letto')).toBeVisible()
  const order = exampleOrder({ customer: 'Ada' })
  await frameText(page, orderQrs(order)[0]!.replace('Ada', 'Eva'))
  await expect(outcome(page)).toContainText('QR non valido')
  await again.click()
  await frameText(page, '["comanda",2,"order"]')
  await expect(outcome(page)).toContainText('QR di una versione più nuova')

  // The parts of a long one from the last, with another order in between.
  const long = orderQrs(exampleOrder({ number: 88, customer: 'Leo', lines: 45 }))
  expect(long).toHaveLength(2)
  await again.click()
  await frameText(page, long[1]!)
  await expect(page.getByText('Un ordine è diviso in 2 QR: manca il QR 1.')).toBeVisible()
  expect(await liveCameras(page)).toBe(1)
  await frameText(page, orderQrs(order)[0]!)
  await expect(outcome(page)).toContainText('n. 77')
  await again.click()
  await frameText(page, long[0]!)
  await expect(outcome(page)).toContainText('n. 88')
  await expect(page.getByText('Un ordine è diviso')).toBeHidden()
  await again.click()
  await frameText(page, orderQrs(order)[0]!)
  await expect(outcome(page)).toContainText('Già presente')
  await close(page)
  await expect(cards(page, 'Ada')).toHaveCount(1)
  await expect(cards(page, 'Ada')).toContainText('Nuovo')
  await expect(cards(page, 'Leo')).toHaveCount(1)
  const sent = () => kitchen.sent.map((operation) => [operation.type, (operation as { via?: string }).via])
  await expect.poll(sent).toEqual([['order.create', 'qr'], ['order.received', undefined], ['order.create', 'qr'], ['order.received', undefined]])
})

test('the camera goes off when the app is hidden, the window closed and the place taken', async ({ page }) => {
  await fakeCamera(page)
  const kitchen = await openKitchen(page, [], { stock: [{ name: 'Salamella' }] })
  await openScan(page)
  await setHidden(page, true)
  expect(await liveCameras(page)).toBe(0)
  await setHidden(page, false)
  await expect.poll(() => liveCameras(page)).toBe(1)
  await close(page)
  await expect.poll(() => liveCameras(page)).toBe(0)
  await openScan(page)
  kitchen.replace()
  await expect(panel(page)).toHaveText('Questo dispositivo è stato sostituito')
  await expect(scanButton(page)).toBeHidden()
  expect(await liveCameras(page)).toBe(0)
})

test('without the permission the window says what to do', async ({ page }) => {
  await fakeCamera(page, { denied: true })
  await openKitchen(page, [], { stock: [{ name: 'Salamella' }] })
  await scanButton(page).click()
  await expect(page.getByRole('dialog')).toContainText('Il permesso per la fotocamera è negato.')
  await expect(page.getByRole('button', { name: 'Riprova' })).toBeVisible()
})

for (const [device, viewport] of [['an iPad', { width: 1080, height: 810 }], ['an iPad held upright', { width: 810, height: 1080 }], ['a phone', { width: 390, height: 844 }]] as const) {
  test(`on ${device} everything fits, and the largest QR is read from the screen`, async ({ page, browser }) => {
    await page.setViewportSize(viewport)
    const lines = Array.from({ length: 45 }, (_, index) => [`Panino con salsiccia ${index}`, 1] as [string, number])
    const kitchen = await openKitchen(page, [{}, { received: false, customer: 'Massimiliano Bartolomeo della Rovere Con', lines }], { stock: [{ name: 'Salamella' }], role: 'cashier' })
    await expect(tile(page, 'Salamella')).toBeVisible()
    const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)
    kitchen.offline = true
    await tile(page, 'Salamella').click()
    await nameField(page).fill('Anna')
    await confirmButton(page).click()
    await expect(confirmation(page).getByRole('button', { name: 'Mostra QR' })).toBeVisible()
    expect(await fits(page)).toBe(true)
    await offer(page).click()

    const other = await (await browser.newContext({ viewport })).newPage()
    await fakeCamera(other)
    await openKitchen(other, [{}], { stock: [{ name: 'Salamella' }] })
    await expect(scanButton(other)).toBeInViewport({ ratio: 1 })
    expect(await other.evaluate(() => [...document.querySelectorAll('main button')].filter(({ scrollWidth, clientWidth }) => scrollWidth > clientWidth).map(({ textContent }) => textContent))).toEqual([])
    expect(await fits(other)).toBe(true)
    await openScan(other)
    for (const part of [1, 2]) {
      const shown = page.getByRole('img', { name: `QR dell'ordine n. 2, parte ${part} di 2` })
      await expect(shown).toBeInViewport({ ratio: 1 })
      await expect(page.getByRole('button', { name: /^(Prossimo QR|Fatto)/ })).toBeInViewport({ ratio: 1 })
      await frame(other, await shown.screenshot())
      if (part === 1) {
        await expect(other.getByText('manca il QR 2')).toBeVisible()
        await page.getByRole('button', { name: 'Prossimo QR (2 di 2)' }).click()
      }
    }
    await expect(outcome(other)).toContainText('Massimiliano Bartolomeo della Rovere Con')
    for (const button of await other.getByRole('dialog').getByRole('button').all()) await expect(button).toBeInViewport({ ratio: 1 })
  })
}
