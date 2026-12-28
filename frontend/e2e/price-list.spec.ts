import { expect, test, type Page } from '@playwright/test'
import { login } from './login'

const dialog = (page: Page) => page.getByRole('dialog')
const save = (page: Page) => dialog(page).getByRole('button', { name: 'Salva' }).click()
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const section = (page: Page, category: string) => page.getByRole('region', { name: category, exact: true })
const productNames = (page: Page, category: string) =>
  section(page, category).locator('tbody td:first-child > span:first-child')

async function addCategory(page: Page, name: string) {
  await button(page, 'Aggiungi categoria').click()
  await dialog(page).getByLabel('Nome').fill(name)
  await save(page)
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible()
}

async function addProduct(page: Page, category: string, name: string, price: string) {
  await button(page, `Aggiungi prodotto a ${category}`).click()
  await dialog(page).getByLabel('Nome').fill(name)
  await dialog(page).getByLabel('Prezzo').fill(price)
  await save(page)
  await expect(dialog(page)).toBeHidden()
}

test.beforeEach(async ({ page }) => {
  await login(page, 'admin')
  await expect(page.getByRole('heading', { name: 'Listino' })).toBeVisible()
})

test('the admin prepares the price list from scratch', async ({ page }) => {
  await expect(page.getByText('Il listino è vuoto')).toBeVisible()

  await addCategory(page, 'Bibite')
  await addCategory(page, 'Panini')
  await addProduct(page, 'Panini', 'Salamella', '5,50')
  await addProduct(page, 'Panini', 'Vegetariano', '5')
  await addProduct(page, 'Panini', 'Porchetta', '6.5')

  // Order, with the keyboard alone: the focus follows the product.
  await button(page, 'Sposta su Porchetta').focus()
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await expect(productNames(page, 'Panini')).toHaveText(['Porchetta', 'Salamella', 'Vegetariano'])
  await expect(button(page, 'Sposta giù Porchetta')).toBeFocused()
  await expect(page.getByRole('status').filter({ hasText: 'Porchetta: posizione 1 di 3' })).toBeAttached()

  await button(page, 'Sposta su Panini').click()
  await expect(page.getByRole('heading', { level: 3 })).toHaveText(['Panini', 'Bibite'])

  // Price, name, category and state of a product.
  await button(page, 'Modifica Vegetariano').click()
  await expect(dialog(page).getByLabel('Prezzo')).toHaveValue('5,00')
  await dialog(page).getByLabel('Prezzo').fill('4,80')
  await dialog(page).getByRole('switch', { name: 'Attivo' }).click()
  await save(page)
  await expect(dialog(page)).toBeHidden()
  await expect(button(page, 'Modifica Vegetariano')).toBeFocused()

  await button(page, 'Modifica Salamella').click()
  await dialog(page).getByLabel('Categoria').selectOption('Bibite')
  await save(page)

  // Everything is on the server.
  await page.reload()
  await expect(page.getByRole('heading', { level: 3 })).toHaveText(['Panini', 'Bibite'])
  await expect(productNames(page, 'Panini')).toHaveText(['Porchetta', 'Vegetariano'])
  await expect(page.getByRole('row', { name: /Vegetariano/ })).toContainText('Non attivo')
  await expect(page.getByRole('row', { name: /Vegetariano/ })).toContainText('4,80 €')
  await expect(section(page, 'Bibite').getByRole('row', { name: /Salamella/ })).toContainText('5,50 €')
})

test('unclear data is explained next to its field, and kept', async ({ page }) => {
  await addCategory(page, 'Dolci')
  await addProduct(page, 'Dolci', 'Crostata', '3')

  await button(page, 'Aggiungi prodotto a Dolci').click()
  await save(page)
  await expect(dialog(page).getByLabel('Nome')).toBeFocused()
  await expect(dialog(page).getByLabel('Nome')).toHaveAccessibleDescription('Scrivi il nome.')

  await dialog(page).getByLabel('Nome').fill('crostata')
  await dialog(page).getByLabel('Prezzo').fill('3,505')
  await save(page)
  await expect(dialog(page).getByLabel('Prezzo')).toBeFocused()
  await expect(dialog(page).getByLabel('Prezzo')).toHaveAccessibleDescription(/al massimo due cifre/)

  await dialog(page).getByLabel('Prezzo').fill('3,50')
  await save(page)
  await expect(dialog(page).getByLabel('Nome')).toHaveAccessibleDescription(/Esiste già un prodotto/)
  await expect(dialog(page).getByLabel('Prezzo')).toHaveValue('3,50')

  // Escape closes, and nothing was saved.
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toBeHidden()
  await expect(productNames(page, 'Dolci')).toHaveText(['Crostata'])
})

test('with no network what was typed stays, and is saved once it is back', async ({ page, context }) => {
  await addCategory(page, 'Fritti')
  await button(page, 'Aggiungi prodotto a Fritti').click()
  await dialog(page).getByLabel('Nome').fill('Patatine')
  await dialog(page).getByLabel('Prezzo').fill('3')

  await context.setOffline(true)
  await save(page)
  await expect(dialog(page).getByRole('alert')).toContainText('Il server non risponde. Quello che hai scritto resta qui')
  await expect(dialog(page).getByLabel('Nome')).toHaveValue('Patatine')

  await context.setOffline(false)
  await save(page)
  await expect(productNames(page, 'Fritti')).toHaveText(['Patatine'])
})

test('a move that fails with no network is undone and explained, even far down the list', async ({ page, context }) => {
  await addCategory(page, 'Contorni')
  await addProduct(page, 'Contorni', 'Insalata', '3')
  await addProduct(page, 'Contorni', 'Verdure', '4')
  await page.setViewportSize({ width: 1180, height: 300 })

  await context.setOffline(true)
  await button(page, 'Sposta su Verdure').click()
  await expect(page.getByRole('alert')).toBeInViewport()
  await expect(page.getByRole('alert')).toContainText("l'ordine non è cambiato")
  await expect(productNames(page, 'Contorni')).toHaveText(['Insalata', 'Verdure'])
})

test('with no network the area opens, says so and tries again', async ({ page, context }) => {
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller?.state)).toBe('activated')
  await context.setOffline(true)
  await page.reload()
  await expect(page.getByRole('alert')).toContainText('controlla la connessione e riprova')

  await context.setOffline(false)
  await button(page, 'Riprova').click()
  await expect(page.getByRole('alert')).toBeHidden()
  await expect(button(page, 'Aggiungi categoria')).toBeVisible()
})

test('an expired session asks to sign in, then the form is still there', async ({ page, context }) => {
  await addCategory(page, 'Birre')
  await button(page, 'Aggiungi prodotto a Birre').click()
  await dialog(page).getByLabel('Nome').fill('Birra rossa')
  await dialog(page).getByLabel('Prezzo').fill('4,50')

  await context.clearCookies()
  await save(page)
  await page.getByLabel('Nome utente').fill('admin')
  await page.getByLabel('Password').fill(process.env.E2E_PASSWORD!)
  await page.getByRole('button', { name: 'Accedi' }).click()

  await expect(dialog(page).getByLabel('Nome')).toHaveValue('Birra rossa')
  await expect(dialog(page).getByLabel('Prezzo')).toHaveValue('4,50')
  await save(page)
  await expect(productNames(page, 'Birre')).toHaveText(['Birra rossa'])
})
