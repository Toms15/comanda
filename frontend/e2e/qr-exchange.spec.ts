import { expect, test, type Page } from '@playwright/test'
import { cancelQrs, orderQrs, stockQrs, type StockOperation } from '../src/exchange-qr'
import { cancelId, type OrderCancel } from '../src/operations'
import { fakeCamera, frame, frameText, liveCameras } from './camera'
import { cards, cart, nameField, tile } from './cashier'
import { closeOtherDevices } from './admin'
import { fakeDevice, held } from './device'
import { exampleOrder } from './example-order'
import { made, openKitchen } from './kitchen'

test.afterEach(closeOtherDevices)

const DEVICE = 'd0000000-0000-4000-8000-0000000000fe'
const SALAMELLA = [{ name: 'Salamella', quantity: 3 }]
const scanButton = (page: Page) => page.getByRole('button', { name: 'Scansiona QR' })
const outcome = (page: Page) => page.getByRole('region', { name: 'Esito' })
const dialog = (page: Page) => page.getByRole('dialog').and(page.locator('[data-state=open]')).last()
const button = (page: Page, name: string | RegExp) => dialog(page).getByRole('button', { name })
const offer = (page: Page) => page.getByRole('button', { name: /^Mostra QR \d/ })
const alarm = (page: Page) => page.getByRole('button', { name: /^Guarda il n\./ })
const again = (page: Page) => page.getByRole('button', { name: /^Scansiona (di nuovo|il prossimo)$/ })
const toList = (page: Page) => page.getByRole('button', { name: /^Ordini/ }).click()
const isOnline = (page: Page) => expect(page.getByText('Online', { exact: true }).first()).toBeVisible()
async function openScan(page: Page) {
  await scanButton(page).click()
  await expect(page.getByText('Inquadra il QR')).toBeVisible()
}

const cancel = (orderId: string, data: object = {}): OrderCancel =>
  ({ id: cancelId(orderId), type: 'order.cancel', author: 'cashier', device: DEVICE, at: Date.now(), data: { order_id: orderId, restock: false, ...data } }) as OrderCancel
const said = (product_id: number, type: string, data: object) =>
  ({ id: crypto.randomUUID(), type, author: 'operator', device: DEVICE, at: Date.now(), data: { product_id, ...data } }) as StockOperation
const load = (productId: number, quantity: number, sequence = 1) => said(productId, 'stock.movement', { kind: 'load', quantity, sequence })

test('the cancellation of an order never received is told by number and name, until it is seen, and stops the order when it comes', async ({ page }) => {
  await fakeCamera(page)
  const kitchen = await openKitchen(page, [], { stock: SALAMELLA })
  await isOnline(page)
  kitchen.offline = true
  const order = exampleOrder({ number: 77, customer: 'Ada' })
  await openScan(page)
  await frameText(page, cancelQrs(cancel(order.id, { reason: 'Allergia' }), { number: 77, customer: 'Ada' })[0]!)
  await expect(outcome(page)).toContainText("Quest'ordine non è ancora arrivato qui.")
  await expect(outcome(page)).toContainText('Allergia')
  expect(await liveCameras(page)).toBe(0)
  await dialog(page).getByRole('button', { name: 'Chiudi' }).first().click()

  // Nobody has said to have seen it: also after a restart.
  await page.reload()
  await expect(page.getByText('1 annullato')).toBeVisible()
  await alarm(page).click()
  await expect(dialog(page)).toContainText('n. 77')
  await expect(dialog(page)).toContainText('Ada')
  await expect(dialog(page)).toContainText('Allergia')
  await button(page, 'Ho visto').click()
  await expect(alarm(page)).toBeHidden()

  await openScan(page)
  await frameText(page, orderQrs(order)[0]!)
  await expect(outcome(page)).toContainText('Importato, ma è annullato')
  await dialog(page).getByRole('button', { name: 'Chiudi' }).first().click()
  await expect(alarm(page)).toBeHidden()
  await page.getByRole('button', { name: /^Conclusi/ }).click()
  await expect(cards(page, 'Ada')).toContainText('Annullato')
  kitchen.offline = false
  await expect.poll(() => made(kitchen).map((operation) => [operation.type, (operation as { via?: string }).via])).toEqual([
    ['order.cancel', 'qr'], ['order.create', 'qr'], ['order.received', undefined],
  ])
})

test('a cancellation read from a QR says what to do with the order as it is, and is seen from there or from its card', async ({ page }) => {
  await fakeCamera(page)
  const kitchen = await openKitchen(page, [{ status: 'ready' }, { status: 'delivered' }], { stock: SALAMELLA })
  await expect(cards(page, 'Cliente 1')).toBeVisible()
  kitchen.offline = true
  await openScan(page)
  const qrOf = (number: number) => cancelQrs(cancel(`a0000000-0000-4000-8000-00000000000${number}`), { number, customer: `Cliente ${number}` })[0]!
  await frameText(page, qrOf(1))
  await expect(outcome(page)).toContainText('È pronto, ma non consegnarlo. Poi tocca «Ho visto» sulla sua scheda.')
  await again(page).click()
  await frameText(page, qrOf(2))
  await expect(outcome(page)).toContainText("L'avevi già consegnato: dillo alla cassa")
  await again(page).click()
  await frameText(page, cancelQrs(cancel(crypto.randomUUID()), { number: 9, customer: 'Eva' })[0]!)
  await button(page, 'Ho visto').click()
  await expect(outcome(page)).toContainText('Annullamento visto')
  await again(page).click()
  await frameText(page, qrOf(1))
  await expect(outcome(page)).toContainText('Già annullato')
  await again(page).click()
  // Of the stock, which is for the cashier.
  await frameText(page, stockQrs([load(1, 5)])[0]![0]!)
  await expect(outcome(page)).toContainText('Questo QR è per la cassa')
  await dialog(page).getByRole('button', { name: 'Chiudi' }).first().click()
  await expect(page.getByText('2 annullati').filter({ visible: true })).toHaveCount(1)
  await expect(cards(page, 'Cliente 1')).toContainText('Non consegnarlo')
})

test('without network the cashier is offered the QR of a cancellation first, told apart from that of an order', async ({ page }) => {
  await fakeDevice(page)
  const kitchen = await openKitchen(page, [{ received: false, customer: 'Ada' }, { customer: 'Bea', status: 'preparing' }], { stock: SALAMELLA, role: 'cashier' })
  await expect(tile(page, 'Salamella')).toBeVisible()
  kitchen.offline = true
  await expect(offer(page)).toHaveText(/1 ordine/)
  await toList(page)
  const row = page.getByRole('listitem').filter({ hasText: 'Bea' })
  await row.getByRole('button').click()
  await button(page, "Annulla l'ordine…").click()
  await button(page, 'No').first().click()
  await button(page, "Annulla l'ordine").last().click()
  await expect(dialog(page)).toContainText("avvisa l'operatore a voce o mostragli il QR")
  await button(page, 'Chiudi').last().click()
  await expect(offer(page)).toHaveText(/2 da mostrare/)
  await offer(page).click()
  await expect(page.getByRole('img', { name: "QR di annullamento dell'ordine n. 2" })).toBeVisible()
  await expect(dialog(page)).toContainText('Annullamento')
  await expect(dialog(page)).toContainText('Da qui non si sa se ha già iniziato')
  await button(page, 'Fatto, prossimo ordine').click()
  await expect(page.getByRole('img', { name: "QR dell'ordine n. 1" })).toBeVisible()
  await expect(dialog(page)).not.toContainText('Annullamento')
  await button(page, 'Fatto').click()
  await expect(page.getByRole('button', { name: 'senza conferma' })).toHaveText(/^2 senza conferma/)
  // Once the operator has received it from the server, nothing is left to show.
  kitchen.offline = false
  kitchen.receive('a0000000-0000-4000-8000-000000000001')
  await expect(page.getByRole('button', { name: 'senza conferma' })).toBeHidden({ timeout: 20_000 })
})

test('a cancellation whose answers the operator loses is offered all the same, although they go on asking, until they have it', async ({ page }) => {
  const kitchen = await openKitchen(page, [{ customer: 'Ada', status: 'preparing' }], { stock: SALAMELLA, role: 'cashier' })
  await isOnline(page)
  kitchen.lost = true
  kitchen.cancel(1)
  await expect(offer(page)).toBeVisible({ timeout: 20_000 })
  await expect(page.getByText('Online', { exact: true }).first()).toBeVisible()
  kitchen.lost = false
  await expect(offer(page)).toBeHidden({ timeout: 10_000 })
})

test('the cashier reads the stock with an order in progress, which stays as it was, and is told once', async ({ page }) => {
  await fakeCamera(page)
  await fakeDevice(page)
  const names = Array.from({ length: 30 }, (_, index) => ({ name: `Panino ${index + 1}`, quantity: 1 }))
  const kitchen = await openKitchen(page, [{}], { stock: [...SALAMELLA, ...names], role: 'cashier' })
  await tile(page, 'Salamella').click()
  await nameField(page).fill('Zoë')
  const before = await tile(page, 'Salamella').boundingBox()
  kitchen.offline = true
  await toList(page)
  await openScan(page)
  await expect.poll(() => held(page)).toBe(1)

  const texts = stockQrs([load(1, 20), ...names.map((_, index) => load(index + 2, 10))])[0]!
  expect(texts.length).toBeGreaterThan(1)
  await frameText(page, texts[1]!)
  await expect(page.getByText(`Le scorte sono divise in ${texts.length} QR: manca il QR 1. Finché non li leggi tutti non cambia nulla.`)).toBeVisible()
  await expect(page.getByText('Operazioni in coda: 0')).toBeVisible()
  await frameText(page, texts[0]!)
  await expect(outcome(page)).toContainText('Scorte aggiornate')
  await expect(outcome(page)).toContainText('Sono cambiati anche altri 26 prodotti.')
  expect(await liveCameras(page)).toBe(0)
  await again(page).click()
  await frameText(page, stockQrs([load(1, 5, 2)])[0]![0]!)
  await expect(outcome(page)).toContainText('Salamella: 5 pezzi pronti')
  await again(page).click()
  await frameText(page, orderQrs(exampleOrder({}))[0]!)
  await expect(outcome(page)).toContainText("Questo QR è per l'operatore")
  await dialog(page).getByRole('button', { name: 'Chiudi' }).first().click()

  await page.getByRole('button', { name: 'Vendita' }).click()
  await expect(nameField(page)).toHaveValue('Zoë')
  await expect(cart(page)).toContainText('Salamella')
  // 3 and 25 more: one is in the order already made, and one in the cart.
  await expect(tile(page, 'Salamella')).toContainText('26 pz')
  expect(await tile(page, 'Salamella').boundingBox()).toEqual(before)
  await expect(page.locator('[data-news]')).toBeVisible()
  kitchen.offline = false
  await expect(page.getByText('Operazioni in coda: 0')).toBeVisible({ timeout: 20_000 })
  await expect(tile(page, 'Salamella')).toContainText('26 pz')
  expect(made(kitchen)).toHaveLength(32)
})

test('a cashier who is replaced stops reading at once', async ({ page }) => {
  await fakeCamera(page)
  const kitchen = await openKitchen(page, [{}], { stock: SALAMELLA, role: 'cashier' })
  await toList(page)
  await openScan(page)
  kitchen.replace()
  await expect(page.getByText('Inquadra il QR')).toBeHidden()
  expect(await liveCameras(page)).toBe(0)
})

test('the QR for the cashier has what they may still not have, and stands out when they cannot be reached', async ({ page, browser }) => {
  await fakeDevice(page)
  const kitchen = await openKitchen(page, [{}], { stock: [...SALAMELLA, { name: 'Patatine' }] })
  await page.getByRole('button', { name: 'Scorte' }).click()
  const forCashier = page.getByRole('button', { name: /^QR per la cassa/ })
  await expect(forCashier).toBeDisabled()
  kitchen.cashierSeenAgo = 60_000
  kitchen.load(1, 20)
  kitchen.mark(2, 'sold_out')
  await expect(forCashier).toHaveText(/2 prodotti/)
  await expect(forCashier).toHaveClass(/bg-note/)
  await expect.poll(() => held(page)).toBe(1)
  await forCashier.click()
  const shown = page.getByRole('img', { name: 'QR delle scorte' })
  await expect(dialog(page)).toContainText('Da qui non si sa se è stato letto')

  const cashier = await (await browser.newContext()).newPage()
  await fakeCamera(cashier)
  await openKitchen(cashier, [{}], { stock: [...SALAMELLA, { name: 'Patatine' }], role: 'cashier' })
  await toList(cashier)
  await openScan(cashier)
  await frame(cashier, await shown.screenshot())
  await expect(outcome(cashier)).toContainText('Salamella: 20 pezzi pronti')
  await expect(outcome(cashier)).toContainText('Patatine: esaurito')

  // Showing it says nothing: only the server tells that the cashier is there.
  await button(page, 'Fatto').click()
  await expect(forCashier).toHaveText(/2 prodotti/)
  kitchen.cashierSeenAgo = 500
  await expect(forCashier).toBeDisabled({ timeout: 20_000 })
  await expect(forCashier).toHaveText(/0 prodotti/)
})

for (const [device, viewport] of [['an iPad', { width: 1080, height: 810 }], ['a small iPad', { width: 1024, height: 768 }], ['an iPad held upright', { width: 810, height: 1080 }], ['a phone', { width: 390, height: 844 }]] as const) {
  const LONGEST = { number: 999_999, customer: 'Massimiliano Bartolomeo della Rovere Con' }
  const fits = async (page: Page) => {
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    for (const item of await dialog(page).getByRole('button').all()) await expect(item).toBeInViewport({ ratio: 0.99 })
  }

  test(`on ${device} all there is to show and to read fits in the screen`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await fakeCamera(page)
    const kitchen = await openKitchen(page, [LONGEST], { stock: SALAMELLA, role: 'cashier' })
    await isOnline(page)
    kitchen.cancel(1, { reason: 'Il cliente ha cambiato idea' })
    await toList(page)
    await page.getByRole('button', { name: /^Annullati/ }).click()
    await page.getByRole('listitem').getByRole('button').click()
    await button(page, 'Mostra QR').click()
    await expect(page.getByRole('img', { name: /^QR di annullamento/ })).toBeInViewport({ ratio: 1 })
    await fits(page)
    await button(page, 'Fatto').click()
    await expect(scanButton(page)).toBeInViewport({ ratio: 1 })
    await openScan(page)
    await fits(page)
    await frameText(page, stockQrs([load(1, 20)])[0]![0]!)
    await expect(outcome(page)).toBeVisible()
    await fits(page)
  })

  test(`on ${device} a cancellation never received and the QR of the stock fit in the screen of the operator`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await fakeCamera(page)
    const kitchen = await openKitchen(page, [], { stock: [{ name: 'Salamella', status: 'sold_out' }] })
    await isOnline(page)
    kitchen.offline = true
    await openScan(page)
    await frameText(page, cancelQrs(cancel(crypto.randomUUID(), { reason: 'Allergia' }), LONGEST)[0]!)
    await expect(outcome(page)).toBeVisible()
    await fits(page)
    await dialog(page).getByRole('button', { name: 'Chiudi' }).first().click()
    await alarm(page).click()
    await expect(dialog(page)).toContainText('999999')
    await fits(page)
    await button(page, 'Ho visto').click()
    await page.getByRole('button', { name: 'Scorte' }).click()
    await fits(page)
    await page.getByRole('button', { name: /^QR per la cassa/ }).click()
    await expect(page.getByRole('img', { name: 'QR delle scorte' })).toBeInViewport({ ratio: 1 })
    await fits(page)
  })
}

test('at 1024 px, while connecting and with an update, nothing in the header covers the last sync', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 })
  const kitchen = await openKitchen(page, [{}], { stock: SALAMELLA, role: 'cashier' })
  await isOnline(page)
  kitchen.silent = true
  await page.reload()
  await expect(page.getByText('Connessione in corso…')).toBeVisible()
  // As wide as «Aggiorna ora», which takes the place of the name of the user.
  await page.evaluate(() => {
    const user = [...document.querySelectorAll<HTMLElement>('header > span')].at(-1)!
    Object.assign(user.style, { width: '144px', flexShrink: '0' })
  })
  // What is beside each label is its last part.
  const right = async (text: string) => { const box = (await page.getByText(text).locator('strong').boundingBox())!; return box.x + box.width }
  const operator = (await page.getByText('Operatore non si sa').locator('xpath=../..').boundingBox())!
  expect(Math.max(await right('Ultima sinc'), await right('Operazioni in coda'))).toBeLessThan(operator.x)
  expect(operator.x + operator.width).toBeLessThan((await page.getByRole('button', { name: 'Esci', exact: true }).boundingBox())!.x - 144)
})
