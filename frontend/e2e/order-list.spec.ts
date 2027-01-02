import { expect, test, type Page } from '@playwright/test'
import { closeOtherDevices, openAdmin } from './admin'
import { cart, confirmation, confirmButton, nameField, openCashier, setKeyboard, simulateKeyboard, tile, unique } from './cashier'
import { login } from './login'
import { openKitchen, type Example, type Stocked } from './kitchen'
import { freeDatabase, keepDatabaseBusy } from './offline'

test.afterEach(closeOtherDevices)

const PRODUCT = 'Salamella'
const LONG = 'Massimiliano Bartolomeo della Rovere Con'
const DEVICES = Object.entries({ iPad: { width: 1080, height: 810 }, 'upright iPad': { width: 810, height: 1080 }, iPhone: { width: 390, height: 844 } })

const openStand = (page: Page, orders: Example[] = [], stock: Stocked[] = [{ name: PRODUCT }]) => openKitchen(page, orders, { stock, role: 'cashier' })
const toList = (page: Page) => page.getByRole('button', { name: 'Ordini', exact: true }).click()
const toSale = (page: Page) => page.getByRole('button', { name: 'Vendita' }).click()
const search = (page: Page) => page.getByLabel('Cerca un ordine per numero o nome')
const rows = (page: Page) => page.getByRole('region', { name: 'Ordini della serata' }).getByRole('listitem')
const detail = (page: Page) => page.getByRole('dialog')
const presence = (page: Page) => page.getByRole('region', { name: 'Sincronizzazione' }).getByText(/^\s*Operatore/)
const numbers = async (page: Page) => (await rows(page).allTextContents()).map((text) => Number(/Ordine (\d+)/.exec(text)![1]))
/** Where everything that can be touched in the till is, and what it says. */
const till = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('header button, main button, main input')].map((item) => {
      const { x, y, width, height } = item.getBoundingClientRect()
      return [item.textContent, (item as HTMLInputElement).value, x, y, width, height].join('|')
    }),
  )

for (const [device, viewport] of DEVICES) {
  test(`on ${device} the order in progress is found as it was after a look at the list`, async ({ page }) => {
    await page.setViewportSize(viewport)
    const stock = Array.from({ length: 24 }, (_, index) => ({ name: `${PRODUCT} ${index + 1}` }))
    await openStand(page, [{ number: 57 }], stock)
    for (const { name } of stock.slice(0, 12)) await page.getByRole('button', { name, exact: false }).and(page.locator('ul button.text-left')).first().click()
    await cart(page).getByRole('button', { name: /Foglietto n\./ }).click()
    await page.getByRole('dialog').getByRole('button', { name: '7', exact: true }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Usa il numero' }).click()
    await nameField(page).fill('Anna')
    await page.getByLabel('Nota').fill('Senza cipolla')
    await cart(page).getByRole('button', { name: '100', exact: false }).last().click()
    await expect(cart(page)).toContainText('corretto')
    await page.locator('ul button.text-left').nth(20).scrollIntoViewIfNeeded()
    // The windows and the pauses after them are over.
    await page.waitForTimeout(600)
    const before = await till(page)
    const scrolled = await page.evaluate(() => scrollY)
    if (viewport.width < 1024) expect(scrolled).toBeGreaterThan(300)

    // Always one tap away, wherever the page is.
    await expect(page.getByRole('button', { name: 'Ordini', exact: true })).toBeInViewport({ ratio: 1 })
    await toList(page)
    expect(await page.evaluate(() => scrollY)).toBe(0)
    await expect(rows(page)).toHaveCount(1)
    await expect(cart(page)).toBeHidden()
    await search(page).fill('57')
    await toSale(page)
    await expect(cart(page)).toBeVisible()
    await expect.poll(() => till(page)).toEqual(before)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(viewport.width)

    await confirmButton(page).click()
    await expect(confirmation(page)).toContainText('Anna')
    // The confirmation stays too, with its change.
    await toList(page)
    await expect(rows(page).filter({ hasText: 'Anna' })).toContainText('Ordine 7')
    await toSale(page)
    await expect(confirmation(page)).toContainText('Senza cipolla')
  })
}

test('what the operator says while the list is open is still news on the way back', async ({ page }) => {
  const kitchen = await openStand(page, [{ number: 57 }], [{ name: PRODUCT, quantity: 6 }])
  await expect(tile(page, PRODUCT)).toContainText('5 pz')
  await toList(page)
  kitchen.load(1, 30)
  kitchen.status(1, 'ready')
  await expect(rows(page)).toContainText('Pronto', { timeout: 5000 })
  await page.waitForTimeout(300)
  await expect(page.locator('[data-news]')).toHaveText('')
  await toSale(page)
  await expect(page.locator('[data-news]')).toContainText('30 pezzi pronti')
})

for (const [device, viewport] of DEVICES.slice(1)) {
  test(`on ${device} the way back to the sale and the search stay in sight down the list, and cover nothing`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await openStand(page, Array.from({ length: 30 }, () => ({})))
    await toList(page)
    await rows(page).last().scrollIntoViewIfNeeded()
    const back = page.getByRole('button', { name: 'Vendita' })
    await expect(back).toBeInViewport({ ratio: 1 })
    await expect(search(page)).toBeInViewport({ ratio: 1 })
    const [header, field] = [(await page.getByRole('banner').boundingBox())!, (await search(page).boundingBox())!]
    expect(field.y).toBeGreaterThanOrEqual(header.y + header.height)
    // On a phone most of the screen is left to the orders.
    expect(field.y + field.height).toBeLessThan(viewport.height * 0.17)
    await rows(page).last().getByRole('button').click()
    await expect(detail(page)).toBeVisible()
    // Behind the window, not above it.
    const above = await page.evaluate(() => document.elementFromPoint(60, 30)!.closest('header'))
    expect(above).toBeNull()
    await page.keyboard.press('Escape')
    await expect(detail(page)).toBeHidden()

    await search(page).fill('1')
    await toSale(page)
    // News about the products stay below the header.
    await page.locator('ul button.text-left').first().scrollIntoViewIfNeeded()
    await page.evaluate(() => scrollTo(0, 500))
    const news = (await page.locator('[data-news]').boundingBox())!
    expect(news.y).toBeGreaterThanOrEqual(header.height)
  })

  test(`on ${device} going back with the keys, what has the focus is never under the header`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await openStand(page, Array.from({ length: 30 }, () => ({})))
    await toList(page)
    await rows(page).last().getByRole('button').focus()
    for (let step = 0; step < 29; step++) {
      await page.keyboard.press('Shift+Tab')
      const covered = await page.evaluate(() => {
        const { left, top, bottom } = document.activeElement!.getBoundingClientRect()
        return [top + 2, bottom - 2].some((y) => !document.activeElement!.contains(document.elementFromPoint(left + 20, y)))
      })
      expect(covered, `step ${step}`).toBe(false)
    }
  })

  test(`on ${device} the cart above the keyboard is not covered by the header`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await simulateKeyboard(page)
    await openStand(page)
    await tile(page, PRODUCT).click()
    await nameField(page).click()
    await setKeyboard(page, 400, 0)
    await expect.poll(async () => (await cart(page).getByRole('heading').boundingBox())!.y).toBeLessThan(60)
    expect(await cart(page).getByRole('heading').evaluate((title) => {
      const { x, y, height } = title.getBoundingClientRect()
      return title.contains(document.elementFromPoint(x + 5, y + height / 2))
    })).toBe(true)
  })
}

test('with the keys the focus stays on what was pressed, and no field takes it by itself', async ({ page }) => {
  await openStand(page, [{ number: 57 }])
  const focused = () => page.evaluate(() => document.activeElement!.textContent!.trim())
  for (const name of ['Ordini', 'Vendita']) {
    await page.getByRole('button', { name, exact: true }).focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('button', { name, exact: true })).toHaveAttribute('aria-pressed', 'true')
    expect(await focused()).toBe(name)
  }
  // Leaving a field closes its keyboard, however the button was pressed.
  await nameField(page).focus()
  await page.getByRole('button', { name: 'Ordini', exact: true }).evaluate((button: HTMLElement) => button.click())
  expect(await page.evaluate(() => document.activeElement!.matches('input'))).toBe(false)
})

test('if the device does not answer, the list says so instead of looking empty', async ({ page }) => {
  await openStand(page, [{ number: 57 }])
  await expect(tile(page, PRODUCT)).toBeVisible()
  await keepDatabaseBusy(page)
  await toList(page)
  await expect(page.getByRole('alert')).toContainText('Sto ancora leggendo gli ordini')
  // Once the sync has given up too.
  await expect(page.getByRole('alert')).toContainText('I dati di questo dispositivo non si aprono', { timeout: 15_000 })
  await expect(page.getByRole('alert')).toHaveCount(1)
  await freeDatabase(page)
  await expect(rows(page)).toHaveCount(1)
})

for (const width of [390, 375, 320]) {
  test(`${width} px wide, the notice about the states always fits its box and moves nothing`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    const kitchen = await openStand(page, [{ number: 57 }])
    await toList(page)
    const notice = page.getByText(/^(Stati di preparazione|Senza rete|L'operatore non è collegato)/).and(page.locator(':not([role=status])'))
    const spoken = page.getByRole('region', { name: 'Ordini della serata' }).getByRole('status')
    const check = async (text: RegExp) => {
      await expect(notice).toHaveText(text, { timeout: 5000 })
      expect(await notice.evaluate((box) => box.scrollHeight - box.clientHeight)).toBeLessThanOrEqual(0)
      return (await notice.boundingBox())!.height
    }
    // The header is always one row high, also with «Aggiorna» in place of the name, as in `UpdateButton.vue`.
    const outside = await page.getByRole('banner').evaluate(async (header) => {
      // The button just pressed changes its border little by little, and so its width.
      await Promise.all(header.getAnimations({ subtree: true }).map(({ finished }) => finished))
      const last = [...header.querySelectorAll('button')].at(-1)!
      const update = last.cloneNode() as HTMLElement
      update.textContent = 'Aggiorna'
      // With classes and not with a style, which would win over the narrower padding of the header on a small phone.
      update.classList.remove('px-5', 'text-lg', 'border')
      update.classList.add('px-3', 'text-base', 'border-2')
      const user = last.previousElementSibling!
      const before = [...user.childNodes]
      user.classList.remove('truncate')
      user.replaceChildren(update)
      const { bottom, right } = header.getBoundingClientRect()
      const out = [...header.querySelectorAll('button')].filter((button) => {
        const box = button.getBoundingClientRect()
        return box.bottom > bottom || box.right > right || box.top < 0
      })
      user.replaceChildren(...before)
      user.classList.add('truncate')
      return out.length
    })
    expect(outside).toBe(0)
    const height = await check(/aggiornati alle/)
    await expect(spoken).toHaveText('')
    kitchen.operatorSeenAgo = 40 * 3_600_000
    expect(await check(/risalgono al \d\d\/\d\d, \d\d:\d\d/)).toBe(height)
    await expect(spoken).toContainText("L'operatore non è collegato")
    kitchen.offline = true
    expect(await check(/risalgono alle/)).toBe(height)
    await expect(spoken).toContainText('Senza rete')
    // The longest, with the date of another day.
    await page.clock.setFixedTime(Date.now() + 86_400_000)
    await toSale(page)
    await toList(page)
    expect(await check(/risalgono al \d\d/)).toBe(height)
  })
}

test('a nervous finger on the way to the list stays there', async ({ page }) => {
  await openStand(page, [{ number: 57 }])
  await page.getByRole('button', { name: 'Ordini', exact: true }).dblclick()
  await expect(rows(page)).toHaveCount(1)
  await page.waitForTimeout(300)
  await expect(rows(page)).toHaveCount(1)
})

test('open orders are listed from the oldest and delivered ones from the last, a page at a time', async ({ page }) => {
  const orders = Array.from({ length: 300 }, (_, index) => ({ status: index < 200 ? 'delivered' : 'new', minutesAgo: 400 - index }))
  await openStand(page, orders)
  await toList(page)
  await expect(page.getByRole('button', { name: /Aperti\s*100/ })).toBeVisible()
  await expect.poll(async () => (await numbers(page)).slice(0, 3)).toEqual([201, 202, 203])
  await expect(rows(page)).toHaveCount(30)
  await page.getByRole('button', { name: 'Mostra altri (70)' }).click()
  await expect(rows(page)).toHaveCount(60)

  await page.getByRole('button', { name: /Consegnati\s*200/ }).click()
  await expect.poll(async () => (await numbers(page)).slice(0, 3)).toEqual([200, 199, 198])
  // Whatever is out of sight can be found.
  await search(page).fill('7')
  await expect.poll(async () => (await numbers(page))[0]).toBe(7)
})

for (const [device, viewport] of DEVICES) {
  test(`on ${device} an order is found by number or name, and its details are all there`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await openStand(page, [
      { number: 112, customer: 'Bea' },
      { number: 12, customer: LONG, note: 'Allergia alle noci', status: 'ready', lines: [[PRODUCT, 2], ['Acqua', 1]] },
      { number: 12, customer: 'Niccolò', status: 'delivered', minutesAgo: 90 },
      { number: 999_999, customer: LONG, status: 'preparing' },
    ])
    await toList(page)
    await search(page).fill('12')
    await expect.poll(() => numbers(page)).toEqual([12, 12, 112])
    await expect(rows(page).nth(0)).toContainText('Pronto')
    await expect(rows(page).nth(1)).toContainText('Consegnato')

    await rows(page).nth(0).getByRole('button').click()
    for (const text of ['n. 12', LONG, 'Allergia alle noci', 'Pronto', "Ricevuto dall'operatore", '2 ×Salamella10,00 €', '15,00 €']) {
      await expect(detail(page)).toContainText(text)
    }
    await expect(detail(page)).toContainText(/Confermato\d\d/)
    await detail(page).getByRole('button', { name: 'Chiudi' }).last().click()
    await expect(detail(page)).toBeHidden()

    await search(page).fill('NICCOLO')
    await expect(rows(page)).toHaveCount(1)
    await page.getByRole('button', { name: 'Cancella la ricerca' }).click()
    await expect(search(page)).toHaveValue('')
    await expect(search(page)).toBeFocused()
    await expect(rows(page)).toHaveCount(3)

    await search(page).fill('Ermenegildo')
    await expect(page.getByText('Nessun ordine per «Ermenegildo»')).toBeVisible()
    await page.getByRole('button', { name: "Torna all'elenco" }).click()
    await expect(rows(page)).toHaveCount(3)

    for (const button of await page.locator('header button, main button').filter({ visible: true }).all()) {
      const { width, height } = (await button.boundingBox())!
      expect(Math.min(width, height)).toBeGreaterThanOrEqual(48)
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(viewport.width)
  })
}

test('the keyboard of the search neither moves the cart nor hides the last orders', async ({ page }) => {
  await simulateKeyboard(page)
  await openStand(page, Array.from({ length: 20 }, () => ({})))
  const place = await cart(page).boundingBox()
  const field = await nameField(page).boundingBox()
  await toList(page)
  await search(page).click()
  await setKeyboard(page, 420, 0)
  const bottom = async () => {
    await page.getByRole('list', { name: 'Ordini aperti' }).evaluate((list) => (list.parentElement!.scrollTop = 1e6))
    const { y, height } = (await rows(page).last().boundingBox())!
    return y + height
  }
  await expect.poll(bottom).toBeLessThanOrEqual(420)

  // It is still closing when the cart is back.
  await toSale(page)
  expect(await cart(page).boundingBox()).toEqual(place)
  expect(await nameField(page).boundingBox()).toEqual(field)
  await setKeyboard(page, 810, 0)
  expect(await nameField(page).boundingBox()).toEqual(field)
  // And the one of the cart still works.
  await nameField(page).click()
  await setKeyboard(page, 420, 0)
  await expect.poll(async () => (await nameField(page).boundingBox())!.y).toBeLessThan(420)
})

test('how far an order has got follows the answers, on the confirmation, in the list and in its details', async ({ page }) => {
  const kitchen = await openStand(page)
  await expect(tile(page, PRODUCT)).toBeVisible()
  kitchen.offline = true
  await tile(page, PRODUCT).click()
  await nameField(page).fill('Anna')
  await confirmButton(page).click()
  await expect(confirmation(page)).toContainText('In coda')
  const next = page.getByRole('button', { name: 'Nuovo ordine' })
  const place = await next.boundingBox()
  await toList(page)
  await expect(rows(page)).toContainText('In coda')
  await expect(page.getByText(/Senza rete gli stati di preparazione possono non essere aggiornati: risalgono alle \d\d:\d\d/).first()).toBeVisible()

  kitchen.offline = false
  await expect(rows(page)).toContainText('Sul server', { timeout: 15_000 })
  await rows(page).getByRole('button').click()
  await expect(detail(page)).toContainText("L'operatore non l'ha ancora ricevuto.")
  kitchen.receive(kitchen.sent.find(({ type }) => type === 'order.create')!.id)
  await expect(detail(page)).toContainText("Ricevuto dall'operatore", { timeout: 5000 })
  await page.keyboard.press('Escape')
  await toSale(page)
  await expect(confirmation(page)).toContainText("Ricevuto dall'operatore")
  expect(await next.boundingBox()).toEqual(place)
})

test('a refused order is never said to be on the server', async ({ page }) => {
  const kitchen = await openStand(page)
  kitchen.refuse = true
  await tile(page, PRODUCT).click()
  await nameField(page).fill('Anna')
  await confirmButton(page).click()
  await expect(confirmation(page)).toContainText('Rifiutato dal server')
  await toList(page)
  await rows(page).getByRole('button').click()
  await expect(detail(page)).toContainText("L'operatore non lo riceverà dal server: mostragli il QR")
})

for (const [device, viewport] of DEVICES) {
  test(`on ${device} the cashier is told when the operator is away, and nothing moves`, async ({ page }) => {
    await page.setViewportSize(viewport)
    const kitchen = await openStand(page, [{ number: 57 }])
    await expect(presence(page)).toContainText('collegato')
    const before = await till(page)
    kitchen.operatorSeenAgo = 200_000
    await expect(presence(page)).toContainText('visto 3 min fa', { timeout: 5000 })
    expect(await till(page)).toEqual(before)
    await expect(page.getByRole('status').filter({ hasText: "L'operatore non è collegato." })).toHaveCount(1)
    await expect(confirmButton(page)).toBeVisible()

    // Without the network nobody knows.
    kitchen.offline = true
    await expect(presence(page)).toContainText('non si sa', { timeout: 5000 })
    expect(await till(page)).toEqual(before)
    kitchen.offline = false
    kitchen.operatorSeenAgo = 1000
    await expect(presence(page)).toContainText('collegato', { timeout: 15_000 })
  })
}

for (const role of ['cashier', 'operator']) {
  test(`with something still in the queue the ${role} is asked to leave the app open, and nothing moves`, async ({ page }) => {
    const kitchen = await openKitchen(page, [{ number: 57 }], { stock: [{ name: PRODUCT }], role })
    const invitation = page.getByText("Lascia aperta l'app", { exact: true })
    const last = page.getByRole('button', { name: role === 'cashier' ? 'Conferma ordine' : 'Inizia il n. 57' })
    await expect(last).toBeVisible()
    if (role === 'cashier') {
      await tile(page, PRODUCT).click()
      await nameField(page).fill('Anna')
    }
    kitchen.offline = true
    await last.click()
    await expect(page.getByText('Operazioni in coda: 1')).toBeVisible()
    await expect(page.getByText('Offline', { exact: true }).first()).toBeVisible()
    await page.waitForTimeout(700)
    await expect(invitation).toHaveCount(0)
    const main = await till(page)
    await expect(invitation).toBeVisible({ timeout: 5000 })
    expect(await till(page)).toEqual(main)
    kitchen.offline = false
    await expect(invitation).toHaveCount(0, { timeout: 15_000 })
  })
}

test('with the real operator, an order made by the cashier is received and the operator is seen', async ({ page, browser }) => {
  const product = unique('Focaccina')
  const customer = unique('Vista')
  await (await openAdmin(browser)).addProduct(product, 300)
  const operator = await (await browser.newContext()).newPage()
  await login(operator, 'operator')
  await openCashier(page)
  await tile(page, product).click()
  await nameField(page).fill(customer)
  await confirmButton(page).click()
  await expect(confirmation(page)).toContainText("Ricevuto dall'operatore", { timeout: 10_000 })
  await expect(presence(page)).toContainText('collegato')

  await operator.locator('ol > li').filter({ hasText: customer }).getByRole('button', { name: /Inizia/ }).click()
  await toList(page)
  await search(page).fill(customer)
  await expect(rows(page)).toContainText('In preparazione', { timeout: 10_000 })
})
