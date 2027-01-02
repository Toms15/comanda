import { expect, test } from '@playwright/test'
import { exampleOrder } from './example-order'
import { closeOtherDevices, openAdmin } from './admin'
import { fakeCamera, frameText, liveCameras } from './camera'
import { cards, cart, openCashier, order, tile, unique } from './cashier'
import { enter, openDevice, panel } from './devices'
import { openKitchen } from './kitchen'
import { readyOffline, syncNow } from './offline'
import { orderQrs } from '../src/order-qr'

test.afterEach(closeOtherDevices)

test('in the engine of the iPads, an order made offline survives a reload and is sent later', async ({ page, context, browser }) => {
  const product = unique('Raviola')
  await (await openAdmin(browser)).addProduct(product, 300)
  await openCashier(page, (page) => enter(page, 'cashier'))
  const tile = page.getByRole('button', { name: product }).and(page.locator('ul button.text-left'))
  await expect(tile).toBeVisible()
  await readyOffline(page)

  await context.setOffline(true)
  await tile.click()
  await page.getByLabel('Nome del cliente').fill('Webkit')
  await page.getByLabel('Nota').fill('Senza zucchero')
  await page.getByRole('button', { name: 'Conferma ordine' }).click()
  await expect(page.getByRole('region', { name: 'Ordine confermato' })).toContainText('Webkit')
  await expect(page.getByText('Operazioni in coda: 1')).toBeVisible()

  await page.reload()
  await expect(tile).toBeVisible()
  await expect(page.getByText('Operazioni in coda: 1')).toBeVisible()

  await context.setOffline(false)
  await expect(page.getByText('Operazioni in coda: 0')).toBeVisible({ timeout: 20_000 })
})

test('in the engine of the iPads, an order is cancelled offline, and is still cancelled after a reload and on the server', async ({ page, context, browser }) => {
  const product = unique('Crostata')
  await (await openAdmin(browser)).addProduct(product, 300, { initial_quantity: 5 })
  const customer = unique('Webkit due')
  await openCashier(page, (page) => enter(page, 'cashier'))
  await order(page, product, customer)
  await expect(page.getByText('Operazioni in coda: 0')).toBeVisible()
  await readyOffline(page)

  await context.setOffline(true)
  await page.getByRole('button', { name: /^Ordini/ }).click()
  // The other tests leave more orders than the list shows at first.
  await page.getByLabel('Cerca un ordine per numero o nome').fill(customer)
  await page.getByRole('listitem').filter({ hasText: customer }).getByRole('button').click()
  await page.getByRole('button', { name: "Annulla l'ordine…" }).click()
  await page.getByRole('button', { name: 'Sì, tornano a scorta' }).click()
  await page.getByRole('button', { name: "Annulla l'ordine", exact: true }).click()
  await expect(page.getByText('I prodotti sono tornati a scorta.')).toBeVisible()
  await page.reload()
  await expect(tile(page, product)).toContainText('5 pz')
  await expect(page.getByText('Operazioni in coda: 1')).toBeVisible()
  await context.setOffline(false)
  await expect(page.getByText('Operazioni in coda: 0')).toBeVisible({ timeout: 20_000 })
})

test('in the engine of the iPads, another device takes the place of the cashier, and receives what was still to be sent', async ({ page, context, browser }) => {
  const product = unique('Tigella')
  await (await openAdmin(browser)).addProduct(product, 300)
  await openCashier(page, (page) => enter(page, 'cashier'))
  await readyOffline(page)
  await expect(tile(page, product)).toBeVisible({ timeout: 10_000 })
  await context.setOffline(true)
  const customer = unique('Webkit tre')
  await order(page, product, customer)

  const next = await openDevice(browser, 'cashier')
  await context.setOffline(false)
  await syncNow(page)
  await expect(panel(page)).toHaveText('Questo dispositivo è stato sostituito')
  await expect(cart(page)).toBeHidden()
  await expect(page.getByText('Tutto ciò che hai confermato qui è arrivato al server: puoi uscire.')).toBeVisible()
  await next.getByRole('button', { name: /^Ordini/ }).click()
  await next.getByLabel('Cerca un ordine per numero o nome').fill(customer)
  await expect(next.getByRole('listitem').filter({ hasText: customer })).toHaveCount(1, { timeout: 10_000 })
})

test.describe('without the service worker, which would hide the requests from the test', () => {
  test.use({ serviceWorkers: 'block' })

  test('in the engine of the iPads, an evening is closed and reopened, and its state stays after a reload', async ({ page }) => {
    const kitchen = await openKitchen(page, [{}], { stock: [{ name: 'Salamella' }], role: 'cashier' })
    await page.getByRole('button', { name: /^Ordini/ }).click()
    await page.getByRole('button', { name: 'Chiudi serata…' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Chiudi lo stesso' }).click()
    await expect(page.getByRole('heading', { name: 'Apri una nuova serata' })).toBeVisible()
    // Reloading before the answer would send it again, rightly.
    await expect(page.getByText('Operazioni in coda: 0')).toBeVisible()
    await page.reload()
    await expect(page.getByLabel('Numero del primo foglietto')).toHaveValue('2')
    await page.getByRole('button', { name: "Riapri l'ultima serata…" }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Riapri serata' }).click()
    await expect(page.getByRole('heading', { name: 'Foglietto n. 2' })).toBeVisible()
    await expect.poll(() => kitchen.sent.map(({ type }) => type)).toEqual(['evening.close', 'evening.reopen'])
  })
})

test.describe('without the service worker, as above', () => {
  test.use({ serviceWorkers: 'block' })

  test('in the engine of the iPads, an order is read from its QR without network, and is sent later', async ({ page }) => {
    await fakeCamera(page)
    const kitchen = await openKitchen(page, [], { stock: [{ name: 'Salamella' }] })
    await expect(page.getByText('Online', { exact: true }).first()).toBeVisible()
    kitchen.offline = true
    await page.getByRole('button', { name: 'Scansiona QR' }).click()
    await expect(page.getByText('Inquadra il QR')).toBeVisible()
    await frameText(page, orderQrs(exampleOrder({ customer: 'Zoë 🍺' }))[0]!)
    await expect(page.getByRole('region', { name: 'Esito' })).toContainText('Zoë 🍺')
    expect(await liveCameras(page)).toBe(0)
    await page.reload()
    await expect(cards(page, 'Zoë 🍺')).toBeVisible()
    kitchen.offline = false
    await expect.poll(() => kitchen.sent.map(({ type }) => type)).toEqual(['order.create', 'order.received'])
  })
})

test('in the engine of the iPads, the sound of a new order is on the device and can be decoded', async ({ page, context }) => {
  await page.goto('/')
  await readyOffline(page)
  await context.setOffline(true)
  // Never through the loudspeakers: it is only computed.
  const loudest = await page.evaluate(async () => {
    for (const name of await caches.keys()) {
      const request = (await (await caches.open(name)).keys()).find(({ url }) => url.includes('new-order'))
      if (!request) continue
      const data = await (await fetch(new URL(request.url).pathname)).arrayBuffer()
      const sound = await new OfflineAudioContext(1, 1, 22_050).decodeAudioData(data)
      return Math.max(...sound.getChannelData(0))
    }
  })
  expect(loudest).toBeGreaterThan(0.5)
})
