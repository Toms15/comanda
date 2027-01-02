import { expect, test, type Page } from '@playwright/test'
import { closeOtherDevices, openAdmin } from './admin'
import { cart, confirmation, confirmButton, nameField, openCashier, openOperator, order, tile, unique } from './cashier'
import { made, openKitchen } from './kitchen'
import { login } from './login'
import { freeDatabase, keepDatabaseBusy, readyOffline } from './offline'

test.afterEach(closeOtherDevices)

const stock = (page: Page) => page.getByRole('dialog', { name: 'Scorte' })
const button = (page: Page, name: string) => stock(page).getByRole('button', { name, exact: true })
const quantity = (page: Page) => stock(page).locator('[data-quantity]')
const news = (page: Page) => page.locator('[data-news]')
const mark = (page: Page, product: string) => tile(page, product).locator('[data-mark]')
const question = (page: Page) => page.getByRole('dialog', { name: 'Scorta finita: vendere lo stesso?' })
/** All of it: WebKit rounds, and says 0.9998. */
const VISIBLE = 0.99
const emptyQueue = (page: Page) => expect(page.getByText('Operazioni in coda: 0')).toBeVisible({ timeout: 20_000 })

async function openStock(page: Page, product: string) {
  await page.getByRole('button', { name: 'Scorte' }).click()
  await stock(page).getByRole('button', { name: product }).click()
  await expect(stock(page).getByRole('heading', { name: product, exact: true })).toBeFocused()
}

/** Where they are within the grid: a click may scroll it, with the many products of the other tests. */
const placesOf = (page: Page, products: string[]) =>
  Promise.all(
    products.map((name) =>
      tile(page, name).evaluate((element) => {
        let scrolled = 0
        for (let parent = element.parentElement; parent; parent = parent.parentElement) scrolled += parent.scrollTop
        const { left, top, width, height } = element.getBoundingClientRect()
        return [left, top + scrolled, width, height].map(Math.round)
      }),
    ),
  )

test('what the operator loads reaches the cashier by itself, and nothing moves', async ({ page, browser }) => {
  // Three devices, and a round of the sync between one step and the next.
  test.slow()
  const [product, free] = [unique('Salamella'), unique('Acqua')]
  const customer = unique('Zoë')
  const admin = await openAdmin(browser)
  await admin.addProduct(product, 550, { initial_quantity: 30 })
  await admin.addProduct(free, 100)
  await openCashier(page)
  await expect(tile(page, product)).toContainText('30 pz')
  await tile(page, product).evaluate((button: HTMLElement) => {
    for (let i = 0; i < 28; i++) button.click()
  })
  await expect(tile(page, product)).toContainText('2 pz')
  await nameField(page).fill(customer)
  await confirmButton(page).click()
  await page.getByRole('button', { name: 'Nuovo ordine' }).click()
  await expect(tile(page, product)).toContainText('2 pz')
  await emptyQueue(page)
  const places = () => placesOf(page, [product, free])
  const before = await places()

  const operator = await openOperator(browser)
  await openStock(operator, product)
  await expect(quantity(operator)).toHaveText('2 pz')

  // One tap, and how many are coming only if known.
  await button(operator, 'In rifacimento').click()
  await expect(mark(page, product)).toHaveText('In rifacimento', { timeout: 5000 })
  await button(operator, 'Previsti 30').click()
  await expect(mark(page, product)).toContainText('In rifacimento: 30', { timeout: 5000 })
  expect(await places()).toEqual(before)

  // Scenario 7. What there was can still be sold, even while the load is on its way.
  await tile(page, product).click()
  await tile(page, product).click()
  await expect(question(page)).toBeHidden()
  await button(operator, 'Carica 30').click()
  await expect(stock(operator)).toContainText('Caricati 30: da 2 a 32 pezzi.')
  await expect(tile(page, product)).toContainText('30 pz', { timeout: 5000 })
  // The news of another test may already have taken the place of this one.
  await expect(mark(page, product).filter({ hasText: 'In rifacimento' })).toHaveCount(0)
  await nameField(page).fill(customer)
  await confirmButton(page).click()
  await page.getByRole('button', { name: 'Nuovo ordine' }).click()
  await expect(tile(page, product)).toContainText('30 pz')
  await expect(quantity(operator)).toHaveText('30 pz', { timeout: 5000 })
  expect(await places()).toEqual(before)


  const adminPage = await (await browser.newContext()).newPage()
  await login(adminPage, 'admin')
  await adminPage.getByRole('button', { name: `Modifica ${product}` }).click()
  await expect(adminPage.getByRole('dialog')).toContainText('Già venduti 30 e caricati 30, in tutte le serate: ne restano 30.')
})

test('what the operator marks as sold out reaches cashier and admin, whatever the count says, and nothing moves', async ({ page, browser }) => {
  test.slow()
  const [product, free] = [unique('Salamella'), unique('Acqua')]
  const admin = await openAdmin(browser)
  await admin.addProduct(product, 550, { initial_quantity: 30 })
  await admin.addProduct(free, 100)
  await openCashier(page)
  await expect(tile(page, product)).toContainText('30 pz')
  const places = () => placesOf(page, [product, free])
  const before = await places()
  const operator = await openOperator(browser)
  await openStock(operator, product)

  await button(operator, 'Esaurito').click()
  await expect(tile(page, product)).toContainText('Esaurito', { timeout: 5000 })
  await tile(page, product).click()
  await expect(question(page)).toContainText(`${product}: ne serve 1, l'operatore dice che è esaurito.`)
  await question(page).getByRole('button', { name: 'Annulla' }).click()
  await stock(operator).getByRole('button', { name: free }).click()
  await expect(quantity(operator)).toHaveText('Illimitata')
  await button(operator, 'Esaurito').click()
  await expect(tile(page, free)).toContainText('Esaurito', { timeout: 5000 })
  expect(await places()).toEqual(before)

  // The admin sees the same, and its changes leave the state alone.
  await login(await (await browser.newContext()).newPage(), 'admin')
  const adminPage = browser.contexts().at(-1)!.pages()[0]!
  await expect(adminPage.getByRole('row', { name: new RegExp(product) })).toContainText('Esaurito')
  await adminPage.getByRole('button', { name: `Modifica ${product}` }).click()
  await expect(adminPage.getByRole('dialog')).toContainText('Quantità iniziale')
  await adminPage.getByLabel('Quantità iniziale').fill('40')
  await adminPage.getByRole('button', { name: 'Salva' }).click()
  await expect(stock(operator).getByRole('button', { name: product })).toContainText('Esaurito40', { timeout: 5000 })
})

test('the cashier is told what has just changed, wherever the product is, and the notice fades by itself', async ({ page }) => {
  await page.clock.install()
  const stock = Array.from({ length: 20 }, (_, index) => ({ name: `Panino ${index + 1}`, quantity: 5 }))
  const kitchen = await openKitchen(page, [], { stock, role: 'cashier' })
  await expect(tile(page, 'Panino 20')).toBeAttached()
  await expect(news(page)).toBeEmpty()
  const places = () => Promise.all(['Panino 1', 'Panino 20'].map((name) => tile(page, name).last().boundingBox()))
  const before = await places()

  kitchen.load(20, 30)
  await page.clock.runFor(4000)
  await expect(news(page)).toContainText('Panino 20:30 pezzi pronti')
  await expect(news(page)).toBeInViewport({ ratio: VISIBLE })
  await expect(news(page).locator('svg')).toBeVisible()
  await expect(mark(page, 'Panino 20')).toHaveText('+30 pronti')
  expect(await places()).toEqual(before)

  await page.clock.runFor(11_000)
  await expect(mark(page, 'Panino 20')).toHaveCount(0)
  await expect(news(page).locator('svg')).toHaveCount(0)
  await expect(news(page)).toContainText('Panino 20:30 pezzi pronti')
  expect(await places()).toEqual(before)

  // Opened again, what it already knew is not news.
  await page.reload()
  await expect(news(page)).toContainText('Panino 20:30 pezzi pronti')
  await expect(news(page).locator('svg')).toHaveCount(0)
})

test('changes that arrive together are all told, whatever the clock of the operator says', async ({ page }) => {
  await page.clock.install()
  const names = ['Salamella', 'Acqua', 'Piadina con salsiccia e cipolla caramellata', 'Birra']
  const kitchen = await openKitchen(page, [], { stock: names.map((name) => ({ name, quantity: 5 })), role: 'cashier' })
  await expect(tile(page, 'Birra')).toBeAttached()
  kitchen.offline = true
  await page.clock.runFor(4000)
  const before = await tile(page, 'Birra').boundingBox()
  kitchen.load(1, 30)
  kitchen.load(2, 10)
  kitchen.mark(3, 'sold_out')
  kitchen.offline = false
  await page.clock.runFor(35_000)
  await expect(news(page)).toContainText('3 prodotti cambiati:')
  await expect(mark(page, 'Salamella')).toHaveText('+30 pronti')
  await expect(mark(page, 'Acqua')).toHaveText('+10 pronti')
  await expect(tile(page, names[2]!)).toContainText('Esaurito')
  expect(await tile(page, 'Birra').boundingBox()).toEqual(before)

  await page.clock.runFor(11_000)
  await expect(news(page).locator('svg')).toHaveCount(0)

  // Its clock has gone back by a day.
  kitchen.load(4, 20, { at: Date.now() - 86_400_000 })
  await page.clock.runFor(4000)
  await expect(news(page)).toContainText('Birra:20 pezzi pronti')
  await expect(news(page).locator('svg')).toBeVisible()
  await expect(mark(page, 'Birra')).toHaveText('+20 pronti')
})

test('what arrives while the order is on the screen is told once the products are back', async ({ page }) => {
  await page.clock.install()
  const kitchen = await openKitchen(page, [], { stock: [{ name: 'Salamella', quantity: 5 }, { name: 'Acqua' }], role: 'cashier' })
  await tile(page, 'Acqua').click()
  await nameField(page).fill('Anna')
  await confirmButton(page).click()
  await expect(confirmation(page)).toBeVisible()
  kitchen.load(1, 30)
  await page.clock.runFor(4000)
  await page.waitForTimeout(500)
  for (let i = 0; i < 3; i++) await page.clock.runFor(5000)
  await page.getByRole('button', { name: 'Nuovo ordine' }).click()
  await expect(news(page)).toContainText('Salamella:30 pezzi pronti')
  await expect(news(page).locator('svg')).toBeVisible()
})

test('with no network everything works, and arrives once the network is back', async ({ page, browser }) => {
  const product = unique('Porchetta')
  await (await openAdmin(browser)).addProduct(product, 600, { initial_quantity: 0 })
  await openCashier(page)
  await expect(tile(page, product)).toContainText('Esaurito')
  const operator = await openOperator(browser)
  await readyOffline(operator)
  await operator.context().setOffline(true)

  await openStock(operator, product)
  await button(operator, 'In rifacimento').click()
  await expect(button(operator, 'In rifacimento')).toHaveAttribute('aria-pressed', 'true')
  await stock(operator).getByLabel('Altra quantità da caricare').fill('25')
  await button(operator, 'Carica').click()
  await expect(quantity(operator)).toHaveText('25 pz')
  await expect(button(operator, 'Disponibile')).toHaveAttribute('aria-pressed', 'true')

  await operator.reload()
  await openStock(operator, product)
  await expect(quantity(operator)).toHaveText('25 pz')
  await expect(stock(operator).getByRole('listitem').filter({ hasText: '+25' })).toBeVisible()
  await expect(tile(page, product)).toContainText('Esaurito')
  await operator.context().setOffline(false)
  await expect(tile(page, product)).toContainText('25 pz', { timeout: 20_000 })
  await expect(operator.getByText('Operazioni rifiutate')).toHaveCount(0)
})

test('a nervous finger loads once, and the mistake is corrected by saying how many they were', async ({ page }) => {
  // One in each order.
  const kitchen = await openKitchen(page, [{}, {}], { stock: [{ name: 'Salamella', quantity: 4 }, { name: 'Acqua' }] })
  await openStock(page, 'Salamella')
  await page.waitForTimeout(600)
  const { x, y, width, height } = (await button(page, 'Carica 10').boundingBox())!
  for (let tap = 0; tap < 6; tap++) {
    await page.mouse.click(x + width / 2, y + height / 2)
    await page.waitForTimeout(120)
  }
  await expect(quantity(page)).toHaveText('12 pz')
  await expect(stock(page)).toContainText('Caricati 10: da 2 a 12 pezzi.')
  await expect(stock(page).getByRole('listitem').filter({ hasText: '+10' })).toHaveCount(1)

  // A calm one can load again.
  await expect(button(page, 'Carica 10')).not.toHaveAttribute('aria-disabled', 'true')
  await button(page, 'Carica 30').click()
  await expect(quantity(page)).toHaveText('42 pz')
  await expect(button(page, 'Carica 10')).not.toHaveAttribute('aria-disabled', 'true')

  const latest = stock(page).getByRole('listitem').filter({ hasText: '+30' })
  await latest.getByRole('button', { name: /^Correggi/ }).click()
  const correction = page.getByRole('dialog', { name: 'Correggi il carico' })
  await expect(correction).toContainText('Salamella: +30 registrati')
  const actual = correction.getByLabel('Quanti erano davvero?')
  await actual.fill('40')
  await expect(correction).toContainText('registra un altro carico')
  await expect(correction.getByRole('button', { name: 'Togli' })).toBeDisabled()
  await actual.fill('20')
  await expect(correction).toContainText('La giacenza passa da 42 a 32.')
  await correction.getByRole('button', { name: 'Togli 10' }).dblclick()
  await expect(quantity(page)).toHaveText('32 pz')
  await expect(stock(page)).toContainText('Carico corretto: da 42 a 32 pezzi.')
  await expect(stock(page).getByRole('listitem').filter({ hasText: 'corretto, era +30' })).toContainText('+20')

  await expect.poll(() => made(kitchen).filter(({ type }) => type === 'stock.movement').map(({ data }) => [data.kind, data.quantity])).toEqual([
    ['load', 10], ['load', 30], ['correction', -10],
  ])

  // Closing it with a double tap does not move the order behind.
  await stock(page).getByRole('button', { name: 'Chiudi' }).dblclick()
  await expect(stock(page)).toBeHidden()
  await expect(page.getByRole('region', { name: 'Nuovi', exact: true }).getByRole('listitem')).not.toHaveCount(0)
  expect(made(kitchen).filter(({ type }) => type === 'order.status')).toEqual([])
})

test('a load that another device has just corrected is not said to be corrected here', async ({ page }) => {
  const kitchen = await openKitchen(page, [], { stock: [{ name: 'Salamella', quantity: 2 }] })
  await openStock(page, 'Salamella')
  await expect(button(page, 'Carica 30')).not.toHaveAttribute('aria-disabled', 'true')
  await button(page, 'Carica 30').click()
  await expect(quantity(page)).toHaveText('32 pz')
  await expect.poll(() => kitchen.sent.length).toBe(1)
  await expect(button(page, 'Carica 30')).not.toHaveAttribute('aria-disabled', 'true')
  await stock(page).getByRole('button', { name: /^Correggi/ }).click()
  const correction = page.getByRole('dialog', { name: 'Correggi il carico' })
  await correction.getByLabel('Quanti erano davvero?').fill('10')
  kitchen.correct(kitchen.sent[0]!.id, -10)
  await expect(correction).toContainText('da 22 a', { timeout: 5000 })
  await correction.getByRole('button', { name: /^Togli/ }).click()
  await expect(stock(page)).toContainText("Il carico era già stato corretto da un altro dispositivo: ora è di 20 pezzi. Se non è giusto, correggilo di nuovo.")
  await expect(stock(page)).not.toContainText('Carico corretto')
  await expect(quantity(page)).toHaveText('22 pz')
  expect(made(kitchen)).toHaveLength(1)
})

test('closing and opening again while a load is being saved cannot load twice', async ({ page }) => {
  await openKitchen(page, [], { stock: [{ name: 'Salamella', quantity: 3 }, { name: 'Acqua', quantity: 7 }] })
  await openStock(page, 'Salamella')
  await expect(button(page, 'Carica 10')).not.toHaveAttribute('aria-disabled', 'true')
  await keepDatabaseBusy(page)
  await button(page, 'Carica 10').click()
  await expect(stock(page).getByRole('alert')).toContainText('Sto ancora salvando', { timeout: 6000 })
  for (const product of ['Acqua', 'Salamella']) {
    await stock(page).getByRole('button', { name: 'Chiudi' }).click()
    await openStock(page, product)
    await expect(stock(page).getByRole('alert')).toContainText('Sto ancora salvando')
    await page.waitForTimeout(600)
    await expect(button(page, 'Carica 10')).toHaveAttribute('aria-disabled', 'true')
    await button(page, 'Carica 10').click({ force: true })
  }
  await freeDatabase(page)
  await expect(quantity(page)).toHaveText('13 pz')
  await expect(stock(page)).toContainText('Caricati 10: da 3 a 13 pezzi.')
  await expect(stock(page).getByRole('listitem').filter({ hasText: '+10' })).toHaveCount(1)
  await stock(page).getByRole('button', { name: /^Acqua/ }).click()
  await expect(quantity(page)).toHaveText('7 pz')
  await expect(stock(page)).not.toContainText('Caricati 10')
})

test('a quantity that makes no sense is explained, and a slow or failed save is told', async ({ page }) => {
  await openKitchen(page, [{}], { stock: [{ name: 'Salamella', quantity: 3 }] })
  await openStock(page, 'Salamella')
  const other = stock(page).getByLabel('Altra quantità da caricare')
  for (const typed of ['0', '1000', 'dieci', '']) {
    await other.fill(typed)
    await expect(button(page, 'Carica')).not.toHaveAttribute('aria-disabled', 'true')
    await button(page, 'Carica').click()
    await expect(stock(page)).toContainText('Scrivi un numero da 1 a 999.')
  }
  const place = await button(page, 'Carica 10').boundingBox()
  await keepDatabaseBusy(page)
  await button(page, 'Carica 10').click()
  await expect(stock(page).getByRole('alert')).toContainText('Sto ancora salvando: aspetta.', { timeout: 6000 })
  expect(await button(page, 'Carica 10').boundingBox()).toEqual(place)
  await freeDatabase(page)
  await expect(quantity(page)).toHaveText('12 pz')

  await page.evaluate(() => {
    IDBObjectStore.prototype.add = () => {
      throw new DOMException('Full', 'QuotaExceededError')
    }
  })
  await button(page, 'In rifacimento').click()
  await expect(stock(page).getByRole('alert')).toContainText('Non salvato: riprova.')
  await expect(button(page, 'In rifacimento')).toHaveAttribute('aria-pressed', 'false')
  expect(await button(page, 'Carica 10').boundingBox()).toEqual(place)
})

test('the stock can be reached before the first order, and an order that arrives meanwhile is told until it is seen', async ({ page }) => {
  const kitchen = await openKitchen(page, [], { stock: [{ name: 'Salamella', quantity: 3 }] })
  await expect(page.getByText('Nessun ordine')).toBeVisible()
  await openStock(page, 'Salamella')
  await button(page, 'Carica 10').click()
  kitchen.create(1)
  await expect(stock(page)).toContainText('1 nuovo ordine')
  await expect(quantity(page)).toHaveText('12 pz')
  await stock(page).getByRole('button', { name: 'Chiudi' }).click()
  await expect(page.getByRole('button', { name: 'Inizia il n. 1' })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Nuovi', exact: true }).locator('[data-unseen]')).toBeEmpty()
})

test('a device that receives everything for the first time, a page after the other, does not take old orders for new ones', async ({ page }) => {
  await openKitchen(page, Array.from({ length: 30 }, () => ({})), { pageSize: 8 })
  const column = page.getByRole('region', { name: 'Nuovi', exact: true })
  await expect(column.getByRole('listitem').filter({ hasText: 'Cliente 30' })).toBeAttached()
  await page.waitForTimeout(300)
  await expect(column.locator('[data-unseen]')).toBeEmpty()
})

test('what is in the cart and has just been marked as sold out is asked about before confirming', async ({ page, browser }) => {
  const product = unique('Cassone')
  await (await openAdmin(browser)).addProduct(product, 600)
  await openCashier(page)
  // So the operator has an order to see.
  await order(page, product, unique('Anna'))
  await tile(page, product).click()
  await nameField(page).fill('Bruno')
  const operator = await openOperator(browser)
  await openStock(operator, product)
  await button(operator, 'Esaurito').click()
  await expect(cart(page)).toContainText('ne manca 1', { timeout: 5000 })
  await confirmButton(page).click()
  await expect(question(page)).toContainText("l'operatore dice che è esaurito")
  await question(page).getByRole('button', { name: 'Vendi lo stesso' }).click()
  await expect(confirmation(page)).toContainText('Bruno')
})

for (const [device, width, height] of [['iPad', 1080, 810], ['iPad portrait', 810, 1080], ['iPhone', 390, 844], ['small iPhone', 320, 568]] as const) {
  test(`on ${device} with 20 products everything can be reached, and nothing is too small to press`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    const names = Array.from({ length: 20 }, (_, index) => (index % 4 === 1 ? `Piadina con salsiccia e cipolla caram. ${index}` : `Panino ${index}`))
    await openKitchen(page, [{}], { stock: names.map((name, index) => ({ name, quantity: index * 9, status: index % 5 === 1 ? 'reworking' : undefined, expected: 999 })) })
    await openStock(page, names[17]!)
    for (const name of ['Carica 30', 'Carica']) {
      await button(page, name).scrollIntoViewIfNeeded()
      await expect(button(page, name)).toBeInViewport({ ratio: VISIBLE })
    }
    const cut = await stock(page).evaluate((dialog) =>
      [...dialog.querySelectorAll<HTMLElement>('button, input, h3, p')]
        .filter((item) => item.offsetParent && !item.classList.contains('sr-only'))
        .filter((item) => item.scrollWidth > item.clientWidth + 1 || (item.matches('button, input') && Math.min(item.offsetWidth, item.offsetHeight) < 48))
        .map((item) => item.textContent),
    )
    expect(cut).toEqual([])
    expect(await stock(page).evaluate((dialog) => dialog.scrollWidth - dialog.clientWidth)).toBeLessThanOrEqual(1)
  })
}
