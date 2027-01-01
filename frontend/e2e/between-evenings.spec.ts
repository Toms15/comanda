import { expect, test } from '@playwright/test'
import { closeOtherDevices, openAdmin } from './admin'
import { nameField, openCashier, openOperator, tile, unique, confirmButton, confirmation } from './cashier'
import { login } from './login'
import { readyOffline } from './offline'

test.afterEach(closeOtherDevices)

test('between two evenings operator and admin count what is left, and a sale that arrives late still adds up', async ({ page, browser }) => {
  test.setTimeout(90_000)
  const product = unique('Salamella')
  await (await openAdmin(browser)).addProduct(product, 550, { initial_quantity: 20 })
  await openCashier(page)
  const sell = async (pieces: number) => {
    for (let i = 0; i < pieces; i++) await tile(page, product).click()
    await nameField(page).fill(unique('Zoë'))
    await confirmButton(page).click()
    await expect(confirmation(page)).toBeVisible()
    await page.getByRole('button', { name: 'Nuovo ordine' }).click()
  }
  await sell(5)
  const operator = await openOperator(browser)
  const stock = operator.getByRole('dialog', { name: 'Scorte' })
  await operator.getByRole('button', { name: 'Scorte' }).click()
  await stock.getByRole('button', { name: product }).click()
  const quantity = stock.locator('[data-quantity]')
  await expect(quantity).toHaveText('15 pz', { timeout: 10_000 })
  await expect(stock.getByRole('button', { name: 'Conta i pezzi' })).toBeHidden()

  const admin = await (await browser.newContext()).newPage()
  await login(admin, 'admin')
  const counting = (device: typeof page) => device.getByRole('dialog', { name: /^Conta i pezzi/ })
  await admin.getByRole('button', { name: 'Conta i pezzi' }).click()
  await expect(counting(admin)).toContainText('Si conta solo a serata chiusa')
  await counting(admin).getByRole('button', { name: 'Chiudi' }).click()

  await page.getByRole('button', { name: /^Ordini/ }).click()
  await page.getByRole('button', { name: 'Chiudi serata…' }).click()
  await page.getByRole('dialog').getByRole('button', { name: /^Chiudi (serata|lo stesso)$/ }).click()
  await expect(page.getByRole('heading', { name: 'Apri una nuova serata' })).toBeVisible()

  // Offline, and sent later.
  await expect(stock.getByRole('button', { name: 'Conta i pezzi' })).toBeVisible({ timeout: 10_000 })
  await readyOffline(operator)
  await operator.context().setOffline(true)
  await stock.getByRole('button', { name: 'Conta i pezzi' }).click()
  await counting(operator).getByLabel('Quanti pezzi ci sono davvero?').fill('12')
  await counting(operator).getByRole('button', { name: 'Registra −3' }).click()
  await expect(quantity).toHaveText('12 pz')
  await operator.context().setOffline(false)
  await expect(operator.getByText('Operazioni in coda: 0')).toBeVisible({ timeout: 20_000 })

  await admin.reload()
  await admin.getByRole('button', { name: 'Conta i pezzi' }).click()
  await counting(admin).getByLabel('Prodotto').selectOption({ label: product })
  await counting(admin).getByLabel('Quanti pezzi ci sono davvero?').fill('13')
  await expect(counting(admin)).toContainText('La giacenza passa da 12 a 13.')
  await counting(admin).getByRole('button', { name: 'Registra +1' }).click()
  await expect(counting(admin)).toContainText(`${product}: giacenza da 12 a 13.`)
  await expect(quantity).toHaveText('13 pz', { timeout: 10_000 })

  // The next evening starts from there, and nobody can count any more.
  await page.getByRole('button', { name: 'Vendita' }).click()
  await page.getByRole('button', { name: 'Apri serata' }).click()
  await expect(tile(page, product)).toContainText('13 pz')
  await sell(2)
  await expect(quantity).toHaveText('11 pz', { timeout: 10_000 })
  await expect(stock.getByRole('button', { name: 'Conta i pezzi' })).toBeHidden()
  await expect(operator.getByText('Operazioni rifiutate')).toHaveCount(0)
})
