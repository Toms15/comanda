import { expect, test } from '@playwright/test'
import { closeOtherDevices, openAdmin } from './admin'
import { unique } from './cashier'
import { login } from './login'

test.afterEach(closeOtherDevices)

test('in the engine of the iPads, an order made offline survives a reload and is sent later', async ({ page, context, browser }) => {
  const product = unique('Raviola')
  await (await openAdmin(browser)).addProduct(product, 300)
  await login(page, 'cashier')
  const tile = page.getByRole('button', { name: product }).and(page.locator('ul button.text-left'))
  await expect(tile).toBeVisible()
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller?.state)).toBe('activated')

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
