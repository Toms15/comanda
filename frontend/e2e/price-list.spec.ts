import { expect, test, type Page, type Route } from '@playwright/test'
import { login } from './login'
import { readyOffline } from './offline'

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

  await expect(page.getByText(/Ultimo aggiornamento: \d\d:\d\d/)).toBeVisible()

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
  await expect(page.getByRole('alert')).toContainText('potrebbe non essere aggiornato')
  await expect(productNames(page, 'Contorni')).toHaveText(['Insalata', 'Verdure'])

  // Nothing can be changed starting from a list that may be old. It is loaded again by itself.
  await expect(button(page, 'Modifica Verdure')).toBeDisabled()
  await button(page, 'Modifica Verdure').click({ force: true })
  await expect(dialog(page)).toBeHidden()
  await context.setOffline(false)
  // It tries every 3 seconds, and a busy computer takes a while to answer.
  await expect(page.getByRole('alert')).toBeHidden({ timeout: 15_000 })
  await button(page, 'Modifica Verdure').click()
  await expect(dialog(page)).toBeVisible()
})

test('with no network the area opens, says so and tries again', async ({ page, context }) => {
  await readyOffline(page)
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

test('after a lost answer the price shown is always the one on the server', async ({ page }) => {
  await addCategory(page, 'Gelati')
  await addProduct(page, 'Gelati', 'Cono', '1')
  await addProduct(page, 'Gelati', 'Coppa', '2')
  const loseAnswer = async (route: Route) => {
    if (route.request().method() !== 'PATCH') return route.continue()
    await route.fetch()
    await route.abort()
  }
  const changePrice = async (name: string, price: string) => {
    await button(page, `Modifica ${name}`).click()
    await dialog(page).getByLabel('Prezzo').fill(price)
    await page.route('**/api/admin/products/*', loseAnswer)
    await save(page)
    await expect(dialog(page).getByRole('alert')).toContainText('Il server non risponde')
    await page.unroute('**/api/admin/products/*', loseAnswer)
  }

  // Back to the old price: it must really go back.
  await changePrice('Cono', '1,50')
  await dialog(page).getByLabel('Prezzo').fill('1,00')
  await save(page)
  await expect(dialog(page)).toBeHidden()

  // Given up: the list shows what was saved.
  await changePrice('Coppa', '2,50')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('row', { name: /Coppa/ })).toContainText('2,50 €')

  await page.reload()
  await expect(page.getByRole('row', { name: /Cono/ })).toContainText('1,00 €')
  await expect(page.getByRole('row', { name: /Coppa/ })).toContainText('2,50 €')
})

test('while saving the form stays as it is, and is sent once', async ({ page }) => {
  await addCategory(page, 'Caffetteria')
  await button(page, 'Aggiungi prodotto a Caffetteria').click()
  await dialog(page).getByLabel('Nome').fill('Caffè')
  await dialog(page).getByLabel('Prezzo').fill('1,20')

  const requests: Route[] = []
  await page.route('**/api/admin/products', (route) => void requests.push(route))
  await dialog(page).getByLabel('Prezzo').press('Enter')
  await expect.poll(() => requests.length).toBe(1)

  await page.keyboard.press('Enter')
  await page.keyboard.press('Escape')
  for (const name of ['Annulla', 'Chiudi', 'Salvataggio…']) {
    await dialog(page).getByRole('button', { name }).click({ force: true })
  }
  await page.mouse.click(5, 5)
  await expect(dialog(page)).toBeVisible()
  await expect(dialog(page).getByLabel('Nome')).toBeDisabled()
  await expect(dialog(page).getByRole('switch', { name: 'Attivo' })).toBeDisabled()

  await requests[0]!.abort()
  await expect(dialog(page).getByRole('alert')).toContainText('Il server non risponde')
  await expect(dialog(page).getByLabel('Nome')).toHaveValue('Caffè')
  await expect(dialog(page).getByLabel('Prezzo')).toHaveValue('1,20')
  await expect(dialog(page).getByLabel('Prezzo')).toBeFocused()

  await save(page)
  await expect.poll(() => requests.length).toBe(2)
  await dialog(page).getByRole('button', { name: 'Salvataggio…' }).click({ force: true })
  await requests[1]!.continue()
  await expect(productNames(page, 'Caffetteria')).toHaveText(['Caffè'])
  await page.waitForTimeout(300)
  expect(requests).toHaveLength(2)
})

test('closing the form leaves the page where it was, even if a click gives no focus', async ({ page }) => {
  // As in Safari, where clicking a button does not focus it.
  await page.evaluate(() =>
    document.addEventListener('mousedown', (event) => {
      if ((event.target as Element).closest('button')) event.preventDefault()
    }),
  )
  await addCategory(page, 'Amari')
  await addProduct(page, 'Amari', 'Genziana', '3')
  await page.setViewportSize({ width: 1180, height: 300 })
  const scroll = () => page.evaluate(() => scrollY)

  for (const end of ['Salva', 'Annulla']) {
    await page.evaluate(() => scrollTo(0, document.body.scrollHeight))
    await button(page, 'Modifica Genziana').scrollIntoViewIfNeeded()
    const before = await scroll()
    expect(before).toBeGreaterThan(0)
    await button(page, 'Modifica Genziana').click()
    if (end === 'Salva') await dialog(page).getByLabel('Prezzo').fill('3,20')
    await dialog(page).getByRole('button', { name: end }).click()
    await expect(dialog(page)).toBeHidden()
    await expect(button(page, 'Modifica Genziana')).toBeFocused()
    expect(await scroll()).toBe(before)
  }
})

test.describe('while the list is uncertain', () => {
  let reloads = 0
  let answer: (route: Route) => unknown

  test.beforeEach(async ({ page }) => {
    const now = Date.now()
    await addCategory(page, `Vini ${now}`)
    await addCategory(page, `Vini ${now} bis`)
    await page.clock.install()
    reloads = 0
    answer = (route) => route.abort()
    await page.route('**/api/admin/price-list', (route) => {
      reloads++
      return answer(route)
    })
    await page.route('**/api/admin/categories/order', (route) => route.abort())
  })
  const makeUncertain = (page: Page) => page.getByRole('button', { name: /^Sposta su Vini/ }).last().click()
  const notice = (page: Page) => page.getByRole('alert').filter({ hasText: 'potrebbe non essere aggiornato' })

  test('it is not loaded again after leaving the area', async ({ page }) => {
    const held: Route[] = []
    answer = (route) => void held.push(route)
    await makeUncertain(page)
    await expect.poll(() => held.length).toBe(1)

    await page.getByRole('link', { name: 'Prova lettura QR' }).click()
    await expect(page.getByRole('heading', { name: 'Prova QR' })).toBeVisible()
    const failed = page.waitForEvent('requestfailed')
    await held[0]!.abort()
    await failed
    for (let i = 0; i < 3; i++) await page.clock.runFor(4000)
    expect(reloads).toBe(1)
  })

  test('it is loaded again only while the app is visible', async ({ page }) => {
    const show = (visible: boolean) =>
      page.evaluate((visible) => {
        Object.defineProperty(document, 'hidden', { configurable: true, value: !visible })
        document.dispatchEvent(new Event('visibilitychange'))
      }, visible)
    await makeUncertain(page)
    await expect(notice(page)).toBeVisible()
    await expect.poll(async () => (await page.clock.runFor(4000), reloads)).toBeGreaterThan(1)

    await show(false)
    await page.clock.runFor(4000)
    const before = reloads
    for (let i = 0; i < 3; i++) await page.clock.runFor(4000)
    expect(reloads).toBe(before)

    answer = (route) => route.continue()
    await show(true)
    await expect(notice(page)).toBeHidden()
  })
})

test('with the form of a product open, what has been sold goes on, and what is typed stays', async ({ page }) => {
  await addCategory(page, 'Sfizi')
  await addProduct(page, 'Sfizi', 'Olive', '4')
  let sold = 3
  await page.route('**/api/admin/price-list', async (route) => {
    const response = await route.fetch()
    const list = await response.json()
    const product = list.categories.flatMap(({ products }: { products: { name: string }[] }) => products).find(({ name }: { name: string }) => name === 'Olive')
    Object.assign(product, { initial_quantity: 30, stock: 30 - sold, sold })
    await route.fulfill({ json: list })
  })
  await page.clock.install()
  await page.reload()
  await button(page, 'Modifica Olive').click()
  await dialog(page).getByLabel('Nome').fill('Olive ascolane')
  await expect(dialog(page)).toContainText('Già venduti 3, in tutte le serate: ne restano 27.')

  sold = 5
  await page.clock.runFor(16_000)
  await expect(dialog(page)).toContainText('Già venduti 5, in tutte le serate: ne restano 25.')
  await expect(dialog(page).getByLabel('Nome')).toHaveValue('Olive ascolane')
  await expect(dialog(page).getByLabel('Quantità iniziale')).toHaveValue('30')
})
