import { expect, test } from '@playwright/test'
import { closeOtherDevices, openAdmin } from './admin'
import { openCashier, order, tile, unique } from './cashier'
import { login } from './login'
import { readyOffline } from './offline'

test.afterEach(closeOtherDevices)

test('in the engine of the iPads, an order made offline survives a reload and is sent later', async ({ page, context, browser }) => {
  const product = unique('Raviola')
  await (await openAdmin(browser)).addProduct(product, 300)
  await login(page, 'cashier')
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
  await openCashier(page)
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
