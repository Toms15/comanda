import { expect, test } from '@playwright/test'
import { login } from './login'
import { readyOffline } from './offline'

test('the cashier opens the evening offline, and it is still open after reloading', async ({ page, context }) => {
  await login(page, 'cashier')
  await expect(page.getByRole('heading', { name: 'Apri la serata' })).toBeVisible()
  await expect(page.getByRole('paragraph').filter({ hasText: 'Online' })).toBeVisible()
  await readyOffline(page)
  await context.setOffline(true)

  await page.getByRole('button', { name: 'Apri serata' }).click()
  await expect(page.getByRole('alert')).toContainText('Scrivi il numero stampato sul primo foglietto')
  await page.getByLabel('Numero del primo foglietto').fill('41')
  await page.getByRole('button', { name: 'Apri serata' }).click()
  await expect(page.getByRole('heading', { name: 'Foglietto n. 41' })).toBeVisible()

  await page.reload()
  await expect(page.getByRole('heading', { name: 'Foglietto n. 41' })).toBeVisible()
  await expect(page.getByText('Operazioni in coda: 1')).toBeVisible()

  await context.setOffline(false)
  await expect(page.getByText('Operazioni in coda: 0')).toBeVisible()

  // Closed and reopened offline too: the other tests go on with this same evening.
  await context.setOffline(true)
  await page.getByRole('button', { name: 'Ordini' }).click()
  await page.getByRole('button', { name: 'Chiudi serata…' }).click()
  await expect(page.getByRole('dialog')).toContainText('Nessun ordine in sospeso e niente da inviare.')
  await page.getByRole('dialog').getByRole('button', { name: 'Chiudi serata' }).click()
  await expect(page.getByRole('heading', { name: 'Apri una nuova serata' })).toBeVisible()
  await page.reload()
  await expect(page.getByLabel('Numero del primo foglietto')).toHaveValue('41')
  await page.getByRole('button', { name: "Riapri l'ultima serata…" }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Riapri serata' }).click()
  await expect(page.getByRole('heading', { name: 'Foglietto n. 41' })).toBeVisible()
  await expect(page.getByText('Operazioni in coda: 2')).toBeVisible()
  await context.setOffline(false)
  await expect(page.getByText('Operazioni in coda: 0')).toBeVisible()
})

test('the first slip can have any number the server accepts', async ({ page }) => {
  // A server of its own: the evening of the other tests is another one.
  await page.route('**/api/sync', (route) => route.fulfill({ json: { accepted: [], refused: [], entries: [], cursor: 0, more: false } }))
  await login(page, 'cashier')
  const field = page.getByLabel('Numero del primo foglietto')
  await field.fill('0')
  await page.getByRole('button', { name: 'Apri serata' }).click()
  await expect(page.getByRole('alert')).toContainText('da 1 a 999999.')
  await field.fill('')
  await field.pressSequentially('999999')
  await page.getByRole('button', { name: 'Apri serata' }).click()
  await expect(page.getByRole('heading', { name: 'Foglietto n. 999999' })).toBeVisible()
})
