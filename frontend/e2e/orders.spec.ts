import { expect, test, type Browser, type Locator, type Page } from '@playwright/test'
import { openAdmin } from './admin'
import { login } from './login'

/** Every test shares the server, so each one has names of its own. */
const unique = (name: string) => `${name} ${Math.random().toString(36).slice(2, 7)}`

async function openOperator(browser: Browser) {
  const page = await (await browser.newContext()).newPage()
  await login(page, 'operator')
  await expect(page.getByRole('heading', { name: 'Ordini' })).toBeVisible()
  return page
}

/** The cards of the orders with this customer. */
const cards = (page: Page, customer: string) => page.locator('ol > li').filter({ hasText: customer })
const tile = (page: Page, product: string) => page.getByRole('button', { name: product }).and(page.locator('ul button.text-left'))
const cart = (page: Page) => page.getByRole('region', { name: 'Foglietto' })
const confirmButton = (page: Page) => page.getByRole('button', { name: 'Conferma ordine' })

async function order(page: Page, product: string, customer: string) {
  await tile(page, product).click()
  await page.getByLabel('Nome del cliente').fill(customer)
  await confirmButton(page).click()
  await expect(cart(page).getByRole('status')).toContainText(customer)
}

test('an order reaches the operator within 5 seconds, and the cashier sees what was confirmed', async ({ page, browser }) => {
  const product = unique('Panino')
  const customer = unique('Zoë')
  await (await openAdmin(browser)).addProduct(product, 550)
  const operator = await openOperator(browser)
  await login(page, 'cashier')

  // On an iPad the cart is always beside the products.
  const products = (await tile(page, product).boundingBox())!
  expect((await cart(page).boundingBox())!.x).toBeGreaterThan(products.x + products.width)
  await tile(page, product).click()
  await tile(page, product).click()
  await tile(page, product).click()
  await expect(tile(page, product)).toContainText('3')
  await page.getByRole('button', { name: `Togli un ${product}` }).click()
  await expect(cart(page)).toContainText('Totale11,00 €')

  await confirmButton(page).click()
  await expect(page.getByRole('alert')).toHaveText('Scrivi il nome del cliente.')
  await page.getByLabel('Nome del cliente').fill(customer)
  const number = await cart(page).getByRole('heading').locator('span').last().textContent()
  // A nervous finger.
  await confirmButton(page).dblclick()

  const status = cart(page).getByRole('status')
  await expect(status).toContainText('Ordine confermato')
  await expect(status).toContainText(`n. ${number}`)
  await expect(status).toContainText('11,00 €')

  const card = cards(operator, customer)
  await expect(card).toBeVisible({ timeout: 5000 })
  await expect(card.getByRole('heading')).toContainText(number!)
  await expect(card).toContainText(`2 ×${product}`)
  await expect(card).toContainText('Nuovo')
  await operator.getByRole('button', { name: 'Mostra' }).click()
  // Maybe the order of another test, if it came first.
  const first = operator.locator('li:focus')
  await expect(first).toBeInViewport()
  await expect(first).toContainText('Nuovo')

  await expect(page.getByText('Operazioni in coda: 0')).toBeVisible()
  await operator.waitForTimeout(3500)
  await expect(card).toHaveCount(1)
})

test('five orders made offline survive a reload and all arrive once', async ({ page, context, browser }) => {
  const product = unique('Crescentina')
  const customer = unique('Offline')
  await (await openAdmin(browser)).addProduct(product, 600)
  const operator = await openOperator(browser)
  await login(page, 'cashier')
  await expect(tile(page, product)).toBeVisible()
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller?.state)).toBe('activated')

  await context.setOffline(true)
  for (let index = 1; index <= 5; index++) await order(page, product, `${customer} ${index}`)
  await expect(page.getByText('Operazioni in coda: 5')).toBeVisible()
  await page.reload()
  await expect(page.getByText('Operazioni in coda: 5')).toBeVisible()
  await expect(cards(operator, customer)).toHaveCount(0)

  await context.setOffline(false)
  await expect(cards(operator, customer)).toHaveCount(5, { timeout: 10_000 })
  const shown = await cards(operator, customer).locator('p').allTextContents()
  expect(shown).toEqual([1, 2, 3, 4, 5].map((index) => `${customer} ${index}`))

  await expect(page.getByText('Operazioni in coda: 0')).toBeVisible()
  await operator.reload()
  await expect(cards(operator, customer)).toHaveCount(5)
})

test('when the answer is lost after saving, the order arrives once', async ({ page, browser }) => {
  const product = unique('Crepe')
  const customer = unique('Persa')
  await (await openAdmin(browser)).addProduct(product, 400)
  await login(page, 'cashier')
  await expect(tile(page, product)).toBeVisible()

  let lost = 0
  await page.route('**/api/sync', async (route) => {
    if (lost > 0 || !route.request().postData()?.includes(customer)) return route.fallback()
    lost++
    await route.fetch()
    await route.abort()
  })
  await order(page, product, customer)
  await expect(page.getByRole('paragraph').filter({ hasText: 'Offline' }).first()).toBeVisible()
  await expect(page.getByText('Operazioni in coda: 0')).toBeVisible()

  expect(lost).toBe(1)
  await expect(cards(await openOperator(browser), customer)).toHaveCount(1)
})

test('a price changed with the cart open never changes the amount on the screen nor the one confirmed', async ({ page, browser }) => {
  const product = unique('Birra')
  const customer = unique('Prezzo')
  const change = await (await openAdmin(browser)).addProduct(product, 450)
  await login(page, 'cashier')
  await tile(page, product).click()

  await change({ price_cents: 500 })
  await expect(tile(page, product)).toContainText('5,00 €')
  await expect(cart(page)).toContainText('Totale4,50 €')

  await page.getByLabel('Nome del cliente').fill(customer)
  const sent = page.waitForRequest((request) => !!request.postData()?.includes(customer))
  await confirmButton(page).click()
  await expect(cart(page).getByRole('status')).toContainText('4,50 €')
  const [order] = (await sent).postDataJSON().operations
  expect(order.data.lines).toEqual([expect.objectContaining({ name: product, price_cents: 450, quantity: 1 })])
})

test('on an iPhone the cart is below the products, one tap away', async ({ page, browser }) => {
  const product = unique('Gelato')
  const customer = unique('Telefono')
  await (await openAdmin(browser)).addProduct(product, 250)
  await page.setViewportSize({ width: 390, height: 844 })
  await login(page, 'cashier')
  await tile(page, product).click()
  const products = (await tile(page, product).boundingBox())!
  expect((await cart(page).boundingBox())!.y).toBeGreaterThan(products.y + products.height)

  await page.getByRole('button', { name: /^Carrello \(1\)/ }).click()
  await expect(confirmButton(page)).toBeInViewport()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
  await page.getByLabel('Nome del cliente').fill(customer)
  await confirmButton(page).click()
  await expect(cart(page).getByRole('status')).toContainText(customer)
})

test('when the device is slow to save, the cashier knows what to do and cannot create a second order', async ({ page, browser }) => {
  const product = unique('Toast')
  const customer = unique('Lento')
  await (await openAdmin(browser)).addProduct(product, 350)
  const operator = await openOperator(browser)
  await login(page, 'cashier')
  await tile(page, product).click()
  await page.getByLabel('Nome del cliente').fill(customer)

  // Another transaction keeps the orders busy until it is told to stop.
  await page.evaluate(
    () =>
      new Promise<void>((started) => {
        const opening = indexedDB.open('comanda')
        opening.onsuccess = () => {
          const orders = opening.result.transaction('orders', 'readwrite').objectStore('orders')
          const keepBusy = () => {
            if (document.title !== 'libero') orders.count().onsuccess = keepBusy
            else opening.result.close()
          }
          keepBusy()
          started()
        }
      }),
  )
  await confirmButton(page).click()
  const warning = page.getByRole('alert')
  await expect(warning).toContainText('Sto ancora salvando', { timeout: 6000 })
  await expect(confirmButton(page)).toBeDisabled()
  await expect(page.getByLabel('Nome del cliente')).toBeDisabled()
  // The warning does not push the button out of the cart.
  const bottom = async (item: Locator) => (await item.boundingBox())!.y + (await item.boundingBox())!.height
  expect(await bottom(confirmButton(page))).toBeLessThan(await bottom(page.locator('[data-slot=card]')))
  await tile(page, product).click()
  await expect(cart(page)).toContainText('Totale3,50 €')

  await page.evaluate(() => (document.title = 'libero'))
  await expect(cart(page).getByRole('status')).toContainText(customer)
  await expect(warning).toBeHidden()
  await expect(cards(operator, customer)).toHaveCount(1)
})

test('orders arrived with the screen closed are new, until the operator has seen them', async ({ page, browser }) => {
  const product = unique('Focaccina')
  const customer = unique('Assente')
  await (await openAdmin(browser)).addProduct(product, 300)
  const operator = await openOperator(browser)
  await login(page, 'cashier')
  await order(page, product, customer)
  const card = cards(operator, customer)
  await expect(card).toContainText('Nuovo')

  await operator.reload()
  await expect(card).toContainText('Nuovo')
  await operator.getByRole('button', { name: 'Mostra' }).click()
  // Moved there once they are saved as seen.
  await expect(operator.locator('li:focus')).toBeVisible()
  await expect(card).toContainText('Nuovo')

  await operator.reload()
  await expect(card).toBeVisible()
  await expect(card).not.toContainText('Nuovo')
})
