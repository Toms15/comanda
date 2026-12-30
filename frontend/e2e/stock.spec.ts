import { expect, test, type Browser, type Page } from '@playwright/test'
import { closeOtherDevices, openAdmin } from './admin'
import { cart, confirmation, confirmButton, expectTotal, nameField, openCashier, order, tile, unique } from './cashier'
import { login } from './login'

test.afterEach(closeOtherDevices)

const question = (page: Page) => page.getByRole('dialog', { name: 'Scorta finita: vendere lo stesso?' })
const force = (page: Page) => question(page).getByRole('button', { name: 'Vendi lo stesso' })

/** A cashier with a product of which there are only a few, and how the admin changes it. */
async function openStand(page: Page, browser: Browser, initial_quantity: number, low_stock_threshold = 0) {
  const product = unique('Panino')
  const change = await (await openAdmin(browser)).addProduct(product, 550, { initial_quantity, low_stock_threshold })
  await openCashier(page)
  await expect(page.getByRole('region', { name: 'Sincronizzazione' }).getByRole('paragraph').first()).toHaveText('Online')
  await expect(tile(page, product)).toBeVisible()
  return { product, change }
}

async function anotherCashier(browser: Browser) {
  const page = await (await browser.newContext()).newPage()
  await openCashier(page)
  return page
}

test('the cashier sees the stock go down, is warned, and sells what has run out only by forcing', async ({ page, browser }) => {
  const { product, change } = await openStand(page, browser, 4, 3)
  const item = tile(page, product)
  await expect(item).toContainText('4 pz')
  await expect(item).not.toContainText('Quasi finito')

  // What is in the cart counts, and nothing moves.
  await item.click()
  await expect(item).toContainText('3 pz')
  const place = await item.boundingBox()
  await expect(item).not.toContainText('Quasi finito')
  await item.click()
  await expect(item).toContainText('Quasi finito, 2 pz')
  await item.click()
  await item.click()
  await expect(item.getByText('Esaurito').last()).toBeVisible()
  await expect(item).not.toContainText('pz')
  expect(await item.boundingBox()).toEqual(place)
  await expectTotal(page, '22,00', 4)

  // Refused, nothing changes.
  await item.click()
  await expect(question(page)).toContainText(`${product}: ne servono 5, ne restano 4.`)
  await question(page).getByRole('button', { name: 'Annulla' }).click()
  await expect(question(page)).toBeHidden()
  await expectTotal(page, '22,00', 4)

  // Accepted, it is asked once for this order, from the cart too.
  await cart(page).getByRole('button', { name: `Aggiungi un ${product}` }).click()
  await force(page).click()
  await expect(cart(page)).toContainText('ne manca 1')
  await cart(page).getByRole('button', { name: `Aggiungi un ${product}` }).click()
  await expect(cart(page)).toContainText('ne mancano 2')

  // On a phone too it is never under the buttons.
  await page.setViewportSize({ width: 390, height: 844 })
  const words = (await cart(page).getByText('ne mancano 2').boundingBox())!
  const minus = (await cart(page).getByRole('button', { name: `Togli un ${product}` }).boundingBox())!
  expect(words.x + words.width).toBeLessThanOrEqual(minus.x)
  await page.setViewportSize({ width: 1080, height: 810 })

  await nameField(page).fill('Mario')
  await confirmButton(page).click()
  await expect(confirmation(page)).toContainText('33,00 €')
  await expect(page.getByText('Operazioni in coda: 0')).toBeVisible()
  await page.getByRole('button', { name: 'Nuovo ordine' }).click()

  // The next customer is asked again.
  await item.click()
  await expect(question(page)).toContainText(`${product}: ne serve 1, non ne resta nessuno.`)
  await question(page).getByRole('button', { name: 'Annulla' }).click()

  // The server has the same number, and more from the admin arrive by themselves.
  const [stored] = (await change({ initial_quantity: 10 })).flatMap(({ products }) => products).filter(({ name }) => name === product)
  expect(stored).toMatchObject({ initial_quantity: 10, stock: 4 })
  await expect(item).toContainText('4 pz', { timeout: 5000 })
})

test('a finger that keeps tapping never sells what is not there', async ({ page, browser }) => {
  const { product } = await openStand(page, browser, 2)
  await tile(page, product).scrollIntoViewIfNeeded()
  // On whatever is there, in the place of the product and in that of the button that forces.
  await page.evaluate(async (product) => {
    const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))
    const tap = ({ x, y, width, height }: DOMRect) => {
      const target = document.elementFromPoint(x + width / 2, y + height / 2)!
      for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
        target.dispatchEvent(new (type.startsWith('pointer') ? PointerEvent : MouseEvent)(type, { bubbles: true, cancelable: true }))
      }
    }
    const item = [...document.querySelectorAll('ul button.text-left')].find((button) => button.textContent!.includes(product))!
    for (let i = 0; i < 4; i++) {
      tap(item.getBoundingClientRect())
      await wait(60)
    }
    const button = [...document.querySelectorAll('[role=dialog] button')].find((other) => other.textContent!.includes('Vendi lo stesso'))!
    for (let i = 0; i < 3; i++) {
      tap(button.getBoundingClientRect())
      await wait(60)
    }
  }, product)
  await expect(question(page)).toBeVisible()
  await expect(page.locator('[data-product]')).toContainText('11,00 €')
  await expect(page.locator('[data-product]')).not.toContainText('ne manca')

  // Read, one tap is enough, and a second one does not reach the products behind.
  await force(page).dblclick()
  await expectTotal(page, '16,50', 3)
})

test('a second product that runs out is asked about too, and the tap meant for the first does not sell it', async ({ page, browser }) => {
  const admin = await openAdmin(browser)
  const [first, second] = [unique('Tortellini'), unique('Tortelloni')]
  const sellOut = [await admin.addProduct(first, 800, { initial_quantity: 1 }), await admin.addProduct(second, 900, { initial_quantity: 1 })]
  await openCashier(page)
  for (const product of [first, second]) await tile(page, product).click()
  await nameField(page).fill('Mario')

  await sellOut[0]!({ initial_quantity: 0 })
  await expect(cart(page).getByText('ne manca 1')).toHaveCount(1, { timeout: 5000 })
  await confirmButton(page).click()
  await expect(question(page)).toContainText(first)
  await sellOut[1]!({ initial_quantity: 0 })
  await expect(page.locator('[data-product]').getByText('ne manca 1')).toHaveCount(2, { timeout: 5000 })

  await force(page).dblclick()
  await expect(question(page)).toContainText(second)
  await expect(confirmation(page)).toHaveCount(0)

  // Read, it is sold.
  await force(page).click()
  await expect(confirmation(page)).toContainText('17,00 €')
})

for (const [device, viewport] of Object.entries({ iPad: { width: 1080, height: 810 }, iPhone: { width: 390, height: 844 } })) {
  test(`on ${device} the products are as tall whatever the stock is`, async ({ page, browser }) => {
    await page.setViewportSize(viewport)
    const { product, change } = await openStand(page, browser, 5)
    const item = tile(page, product)
    const height = async () => (await item.boundingBox())!.height
    const usual = await height()
    for (const [quantity, threshold] of [[0, 0], [12, 0], [123, 0], [1234, 0], [99999, 0], [5, 6], [12, 13], [123, 124], [1234, 1235], [99998, 99999]] as const) {
      await change({ initial_quantity: quantity, low_stock_threshold: threshold })
      // As when the app comes back to the foreground: it syncs at once.
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
      await expect(item).toContainText(quantity === 0 ? 'Esaurito' : threshold ? `Quasi finito, ${quantity}` : `€${quantity}`, { timeout: 5000 })
      expect(await height(), `${quantity} pieces, threshold ${threshold}`).toBe(usual)
      const [label, box] = [await item.locator('[data-stock] > *').boundingBox(), await item.locator('[data-stock]').boundingBox()]
      expect(label!.width, `${quantity} pieces, threshold ${threshold}`).toBeLessThanOrEqual(box!.width)
    }
  })
}

test('two cashiers sell the last one: the second is asked before confirming, or offline both succeed', async ({ page, context, browser }) => {
  const { product } = await openStand(page, browser, 1)
  const other = await anotherCashier(browser)
  await tile(page, product).click()
  await nameField(page).fill('Anna')
  await order(other, product, unique('Bruno'))
  await expect(cart(page)).toContainText('ne manca 1', { timeout: 5000 })

  await confirmButton(page).click()
  await expect(question(page)).toContainText('non ne resta nessuno')
  await expect(confirmation(page)).toHaveCount(0)
  await force(page).click()
  await expect(confirmation(page)).toContainText('Anna')
  await page.getByRole('button', { name: 'Nuovo ordine' }).click()

  // With no network each one counts what it knows, and the server takes everything.
  const { product: second } = await (async () => {
    const product = unique('Cassone')
    await (await openAdmin(browser)).addProduct(product, 600, { initial_quantity: 1 })
    return { product }
  })()
  await expect(tile(page, second)).toContainText('1 pz', { timeout: 5000 })
  await expect(tile(other, second)).toContainText('1 pz', { timeout: 5000 })
  await context.setOffline(true)
  await order(other, second, unique('Carla'))
  await order(page, second, unique('Dario'))
  await expect(tile(page, second)).toContainText('Esaurito')
  await context.setOffline(false)
  await expect(page.getByText('Operazioni in coda: 0')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByText('Operazioni rifiutate')).toHaveCount(0)
})

test('a product without a quantity is sold as always', async ({ page, browser }) => {
  const product = unique('Acqua')
  await (await openAdmin(browser)).addProduct(product, 100)
  await openCashier(page)
  for (let i = 0; i < 3; i++) await tile(page, product).click()
  await expect(tile(page, product)).not.toContainText(/pz|Esaurito/)
  await expectTotal(page, '3,00', 3)
})

test('the admin gives a product a quantity, and sees what has been sold', async ({ page, browser }) => {
  const product = unique('Focaccina')
  const admin = await openAdmin(browser)
  await admin.addProduct(product, 300)
  const cashier = await anotherCashier(browser)
  await tile(cashier, product).click()
  await tile(cashier, product).click()
  await nameField(cashier).fill('Mario')
  await confirmButton(cashier).click()
  await expect(cashier.getByText('Operazioni in coda: 0')).toBeVisible()

  await login(page, 'admin')
  const row = page.getByRole('row', { name: new RegExp(product) })
  await expect(row).toContainText('Illimitata')
  await page.getByRole('button', { name: `Modifica ${product}` }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('switch', { name: 'Scorta limitata' }).click()
  await dialog.getByRole('button', { name: 'Salva' }).click()
  await expect(dialog.getByLabel('Quantità iniziale')).toHaveAccessibleDescription(/Scrivi quanti pezzi/)
  await expect(dialog.getByLabel('Soglia di avviso')).toHaveAccessibleDescription(/oppure 0/)
  await dialog.getByLabel('Quantità iniziale').fill('6')
  await dialog.getByLabel('Soglia di avviso').fill('5')
  await expect(dialog).toContainText('Già venduti 2, in tutte le serate: ne restano 4. Se invece i pezzi rimasti sono 6, scrivi 8.')

  // The answer is lost: sent again, it counts once.
  await page.route('**/api/admin/products/*', async (route) => (await route.fetch(), route.abort()), { times: 1 })
  await dialog.getByRole('button', { name: 'Salva' }).click()
  await expect(dialog.getByRole('alert')).toContainText('Il server non risponde')
  await dialog.getByRole('button', { name: 'Salva' }).click()
  await expect(dialog).toBeHidden()
  await expect(row.getByRole('cell', { name: '4', exact: true })).toBeVisible()
  await expect(row).toContainText('Sotto soglia')
  await cashier.getByRole('button', { name: 'Nuovo ordine' }).click()
  await expect(tile(cashier, product)).toContainText('Quasi finito, 4 pz', { timeout: 5000 })

  await page.getByRole('button', { name: `Modifica ${product}` }).click()
  await dialog.getByRole('switch', { name: 'Scorta limitata' }).click()
  await dialog.getByRole('button', { name: 'Salva' }).click()
  await expect(row).toContainText('Illimitata')
})
