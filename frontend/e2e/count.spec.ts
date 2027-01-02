import { expect, test, type Locator, type Page } from '@playwright/test'
import { tile } from './cashier'
import { openKitchen } from './kitchen'
import { login } from './login'
import { freeDatabase, keepDatabaseBusy } from './offline'

const stock = (page: Page) => page.getByRole('dialog', { name: 'Scorte' })
const dialog = (page: Page) => page.getByRole('dialog', { name: /^Conta i pezzi/ })
const counted = (page: Page) => dialog(page).getByLabel('Quanti pezzi ci sono davvero?')
const register = (page: Page) => dialog(page).getByRole('button', { name: /^Registra/ })
const quantity = (page: Page) => stock(page).locator('[data-quantity]')
const adjustments = (kitchen: { sent: { type: string; data: Record<string, unknown> }[] }) =>
  kitchen.sent.filter(({ type }) => type === 'stock.adjustment').map(({ data }) => [data.product_id, data.quantity, data.sequence])

async function openProduct(page: Page, name: string) {
  await page.getByRole('button', { name: 'Scorte' }).click()
  await stock(page).getByRole('button', { name }).click()
  await expect(stock(page).getByRole('heading', { name, exact: true })).toBeFocused()
}
async function openCount(page: Page) {
  const button = stock(page).getByRole('button', { name: 'Conta i pezzi' })
  await expect(button).not.toHaveAttribute('aria-disabled', 'true')
  await button.click()
  await expect(dialog(page).locator('[inert]')).toHaveCount(0)
}

test('the operator counts once the evening is closed: the difference is shown, registered once and sent', async ({ page }) => {
  const kitchen = await openKitchen(page, [{ status: 'delivered' }, { lines: [['Salamella', 2]] }], { stock: [{ name: 'Salamella', quantity: 13, status: 'sold_out' }, { name: 'Acqua' }] })
  await openProduct(page, 'Salamella')
  await expect(quantity(page)).toHaveText('10 pz')
  await expect(stock(page)).toContainText('Puoi contare i pezzi a serata chiusa')
  await expect(stock(page).getByRole('button', { name: 'Conta i pezzi' })).toBeHidden()

  kitchen.changeEvening('close', 1)
  await openCount(page)
  await expect(dialog(page)).toContainText('2 pezzi sono già venduti ma non ancora consegnati')
  await expect(dialog(page)).not.toContainText('Possono mancare')
  await counted(page).fill('10')
  await expect(dialog(page)).toContainText("non c'è niente da registrare")
  await expect(register(page)).toBeDisabled()
  await counted(page).fill('tre')
  await expect(register(page)).toBeDisabled()
  await counted(page).fill('7')
  await expect(dialog(page)).toContainText('La giacenza passa da 10 a 7.')
  await expect(dialog(page).getByRole('definition')).toHaveText(['10', '7', '−3'])
  await dialog(page).getByRole('button', { name: 'Registra −3' }).dblclick()

  await expect(dialog(page)).toBeHidden()
  await expect(quantity(page)).toHaveText('7 pz')
  await expect(stock(page)).toContainText('Conteggio registrato: da 10 a 7 pezzi. È ancora segnato esaurito')
  await expect.poll(() => adjustments(kitchen)).toEqual([[1, -3, 1]])

  // What has no quantity has nothing to be compared with.
  await stock(page).getByRole('button', { name: 'Acqua' }).click()
  await expect(quantity(page)).toHaveText('Illimitata')
  await expect(stock(page).getByRole('button', { name: 'Conta i pezzi' })).toBeHidden()
})

test('what changes while counting is told, and nothing is registered with an evening open', async ({ page }) => {
  const kitchen = await openKitchen(page, [], { stock: [{ name: 'Salamella', quantity: 10 }] })
  kitchen.changeEvening('close', 1)
  await openProduct(page, 'Salamella')
  await openCount(page)
  await counted(page).fill('7')
  kitchen.adjust(1, -2)
  await expect(dialog(page)).toContainText('La giacenza è cambiata da 10 a 8 mentre contavi')
  await expect(register(page)).toHaveText('Registra −1')
  kitchen.changeEvening('reopen', 2)
  await expect(dialog(page)).toContainText('Si conta solo a serata chiusa')
  await expect(register(page)).toBeHidden()
  await dialog(page).getByRole('button', { name: 'Chiudi' }).click()
  await expect(dialog(page)).toBeHidden()
  expect(adjustments(kitchen)).toEqual([])
})

test('the operator is told when something may be missing, and can count all the same', async ({ page }) => {
  const kitchen = await openKitchen(page, [], { stock: [{ name: 'Salamella', quantity: 10 }] })
  kitchen.changeEvening('close', 1)
  kitchen.cashierSeenAgo = 600_000
  await openProduct(page, 'Salamella')
  await openCount(page)
  const warning = dialog(page).getByRole('status').filter({ hasText: 'Possono mancare dei dati' })
  await expect(warning).toContainText('La cassa non è in contatto')
  await expect(warning).toContainText('viene tolta una seconda volta')
  kitchen.cashierSeenAgo = 100
  await expect(warning).toBeHidden({ timeout: 15_000 })
  kitchen.offline = true
  await expect(warning).toContainText('Senza rete. I dati della cassa risalgono alle', { timeout: 15_000 })
  await counted(page).fill('12')
  await expect(dialog(page).getByRole('button', { name: 'Registra +2' })).toBeVisible()
  await register(page).click()
  await expect(quantity(page)).toHaveText('12 pz')
  kitchen.offline = false
  await expect.poll(() => adjustments(kitchen), { timeout: 20_000 }).toEqual([[1, 2, 1]])
})

/** How many times the button has moved while it could be pressed, frame by frame. */
async function watchButton(page: Page) {
  await register(page).evaluate((button) => {
    const seen = ((window as unknown as { moves: object }).moves = { all: 0, active: 0 })
    let before = button.getBoundingClientRect().top
    const look = () => {
      if (!button.isConnected) return
      const { top } = button.getBoundingClientRect()
      if (Math.abs(top - before) > 1) {
        seen.all++
        if (!button.closest('[inert]')) seen.active++
      }
      before = top
      requestAnimationFrame(look)
    }
    look()
  })
  return () => page.evaluate(() => (window as unknown as { moves: { all: number; active: number } }).moves)
}

test('the button never moves under a finger while it can be pressed', async ({ page }) => {
  const kitchen = await openKitchen(page, [{}], { stock: [{ name: 'Salamella', quantity: 10 }] })
  kitchen.changeEvening('close', 1)
  await openProduct(page, 'Salamella')
  await openCount(page)
  await counted(page).fill('7')
  const moves = await watchButton(page)
  kitchen.status(1, 'delivered')
  await expect(dialog(page)).not.toContainText('non ancora consegnato')
  kitchen.cashierSeenAgo = 600_000
  await expect(dialog(page)).toContainText('La cassa non è in contatto', { timeout: 10_000 })
  kitchen.cashierSeenAgo = 100
  await expect(dialog(page)).not.toContainText('La cassa non è in contatto', { timeout: 15_000 })
  await expect(dialog(page)).not.toContainText('Possono mancare', { timeout: 15_000 })
  expect((await moves()).all).toBeGreaterThan(2)
  expect((await moves()).active).toBe(0)
  await expect(dialog(page).locator('[inert]')).toHaveCount(0)
  await register(page).click()
  await expect(quantity(page)).toHaveText('7 pz')
})

/**
 * That it can be read as it is: inside the window, and above the buttons at the bottom, which stay there while it scrolls. By
 * their places and not by what is under a point: while saving the buttons are inert, and would not count as being there.
 */
const expectReadable = (message: Locator) =>
  expect.poll(() => message.evaluate((element) => {
    const { top, bottom } = element.getBoundingClientRect()
    const dialog = element.closest('[role=dialog]')!
    return top >= dialog.getBoundingClientRect().top && bottom <= dialog.querySelector('[data-slot=dialog-footer]')!.getBoundingClientRect().top
  })).toBe(true)

test('a slow save keeps the window blocked and says so', async ({ page }) => {
  const kitchen = await openKitchen(page, [], { stock: [{ name: 'Salamella', quantity: 10 }] })
  kitchen.changeEvening('close', 1)
  await openProduct(page, 'Salamella')
  await openCount(page)
  await counted(page).fill('7')
  await keepDatabaseBusy(page, 'movements')
  await register(page).click()
  await expect(dialog(page).getByRole('alert')).toContainText('Sto ancora salvando', { timeout: 10_000 })
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toBeVisible()
  await expect(dialog(page).locator('[inert]')).toContainText('Annulla')
  await freeDatabase(page)
  await expect(quantity(page)).toHaveText('7 pz', { timeout: 15_000 })
  await expect.poll(() => adjustments(kitchen), { timeout: 20_000 }).toEqual([[1, -3, 1]])
})

test('on a phone a slow save is told in sight, and not behind the buttons', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const kitchen = await openKitchen(page, [{}], { stock: [{ name: 'Salamella', quantity: 10 }] })
  kitchen.changeEvening('close', 1)
  kitchen.cashierSeenAgo = 600_000
  await openProduct(page, 'Salamella')
  await openCount(page)
  await expect(dialog(page)).toContainText('La cassa non è in contatto', { timeout: 10_000 })
  await counted(page).fill('7')
  await keepDatabaseBusy(page, 'movements')
  await register(page).click()
  const alert = dialog(page).getByRole('alert')
  await expect(alert).toContainText('Sto ancora salvando', { timeout: 10_000 })
  await expectReadable(alert)
  await freeDatabase(page)
  await expect(quantity(page)).toHaveText('7 pz', { timeout: 15_000 })
})

test('the cashier has the new stock with no notice, as it did not come from a load', async ({ page }) => {
  const kitchen = await openKitchen(page, [], { stock: [{ name: 'Salamella', quantity: 10 }], role: 'cashier' })
  await expect(tile(page, 'Salamella')).toContainText('10 pz')
  kitchen.adjust(1, -3)
  await expect(tile(page, 'Salamella')).toContainText('7 pz', { timeout: 5000 })
  await expect(page.locator('[data-news]')).toBeEmpty()
})

test('correcting a load counted since says that the stock may be right already, without being sure of it', async ({ page }) => {
  const kitchen = await openKitchen(page, [], { stock: [{ name: 'Salamella', quantity: 0 }] })
  await openProduct(page, 'Salamella')
  const load = stock(page).getByRole('button', { name: 'Carica 30' })
  await expect(load).not.toHaveAttribute('aria-disabled', 'true')
  await load.click()
  await expect(quantity(page)).toHaveText('30 pz')
  kitchen.changeEvening('close', 1)
  await openCount(page)
  await counted(page).fill('20')
  await register(page).click()
  await expect(quantity(page)).toHaveText('20 pz')
  const correct = stock(page).getByRole('button', { name: /^Correggi/ })
  await expect(correct).not.toHaveAttribute('aria-disabled', 'true')
  await correct.click()
  const correction = page.getByRole('dialog', { name: 'Correggi il carico' })
  await expect(correction).toContainText('la giacenza può essere già giusta')
  await expect(correction).not.toContainText('già rimediato')
})

/** The admin's device with a server of its own, which only has this product. */
async function openAdminCount(page: Page) {
  const server = { stock: 10, last: 0, soldAfter: 0, open: false, lost: false, down: false, cashierSeenAgo: 1000, operatorSeenAgo: 1000, awaited: [] as { id: number }[], received: [] as object[] }
  const list = () => ({
    categories: [{
      id: 1, name: 'Panini', active: true, products: [{
        id: 1, name: 'Salamella', price_cents: 550, active: true, initial_quantity: 10, low_stock_threshold: 0, stock: server.stock,
        sold: 0, loaded: 0, adjusted: server.stock - 10, last_adjustment: server.last, undelivered: 2, status: 'available',
      }],
    }],
    evening_open: server.open, cashier_seen_ago: server.cashierSeenAgo, operator_seen_ago: server.operatorSeenAgo, awaited: server.awaited,
  })
  await page.route('**/api/admin/price-list', (route) => (server.down ? route.abort() : route.fulfill({ json: list() })))
  await page.route('**/api/admin/awaited/*/dismiss', (route) => {
    server.awaited = server.awaited.filter(({ id }) => !route.request().url().includes(`/${id}/`))
    return route.fulfill({ json: list() })
  })
  await page.route('**/api/admin/products/1/count', (route) => {
    const { counted, stock, sequence } = route.request().postDataJSON()
    server.received.push({ counted, stock, sequence })
    if (server.open || stock !== server.stock || sequence !== server.last + 1) return route.fulfill({ status: 409, json: { message: '' } })
    Object.assign(server, { stock: counted - server.soldAfter, last: sequence })
    if (!server.lost) return route.fulfill({ json: list() })
    server.down = true
    return route.abort()
  })
  await login(page, 'admin')
  await page.getByRole('button', { name: 'Conta i pezzi' }).click()
  return server
}
const choose = (page: Page) => dialog(page).getByLabel('Prodotto').selectOption('Salamella')

test('the admin counts one product after the other, and is told what may be missing', async ({ page }) => {
  const server = await openAdminCount(page)
  server.cashierSeenAgo = 600_000
  await choose(page)
  await expect(dialog(page)).toContainText('2 pezzi sono già venduti ma non ancora consegnati')
  await expect(dialog(page)).not.toContainText('Possono mancare dei dati')
  await counted(page).fill('7')
  await register(page).click()
  await expect(dialog(page).getByRole('status').filter({ hasText: 'Salamella: giacenza da 10 a 7.' })).toBeVisible()
  await expect(dialog(page).getByLabel('Prodotto')).toBeFocused()
  await choose(page)
  await expect(dialog(page)).toContainText('La cassa non è in contatto')
  await expect(counted(page)).toHaveValue('')

  // Changed by another device since the list was received.
  Object.assign(server, { stock: 6, last: 2 })
  await counted(page).fill('5')
  await register(page).click()
  await expect(dialog(page).getByRole('alert')).toContainText('Non registrato')
  await expect(register(page)).toHaveText('Registra −1')
  await register(page).click()
  await expect(dialog(page)).toContainText('Salamella: giacenza da 6 a 5.')
  expect(server.received).toEqual([{ counted: 7, stock: 10, sequence: 1 }, { counted: 5, stock: 7, sequence: 2 }, { counted: 5, stock: 6, sequence: 3 }])

  await choose(page)
  await counted(page).fill('1')
  server.open = true
  await register(page).click()
  await expect(dialog(page)).toContainText('Si conta solo a serata chiusa')
  await dialog(page).getByRole('button', { name: 'Chiudi' }).click()
  await expect(dialog(page)).toBeHidden()
  await expect(page.getByRole('button', { name: 'Conta i pezzi' })).toBeFocused()
})

const left = { id: 7, role: 'cashier', replaced_ago: 600_000 as number | null, seen_ago: 900_000, queued: 3, refused: 0 }

test('the operator is told of a cashier that was replaced and still has something to send, and what arrives late adds up', async ({ page }) => {
  const kitchen = await openKitchen(page, [], { stock: [{ name: 'Salamella', quantity: 20 }] })
  kitchen.changeEvening('close', 1)
  kitchen.awaited = [left]
  await openProduct(page, 'Salamella')
  await openCount(page)
  const warning = dialog(page).getByRole('status').filter({ hasText: 'Possono mancare dei dati' })
  await expect(warning).toContainText(/La cassa sostituita alle \d\d:\d\d può avere ordini o annullamenti non ancora arrivati: si è collegata l'ultima volta alle \d\d:\d\d, con 3 operazioni da inviare\./)
  await expect(warning).toContainText("l'admin può toglierlo")
  kitchen.awaited = []
  await expect(warning).toBeHidden()
  await dialog(page).getByRole('button', { name: 'Annulla' }).click()
  kitchen.create(1)
  await expect(quantity(page)).toHaveText('19 pz')
})

for (const width of [390, 1080]) {
  test(`the admin stops waiting for a device that will not come back, with ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    const server = await openAdminCount(page)
    server.awaited = [left, { ...left, id: 8, role: 'operator' }, { ...left, id: 9, replaced_ago: null }]
    await page.reload()
    await page.getByRole('button', { name: 'Conta i pezzi' }).click()
    await choose(page)
    await expect(dialog(page)).toContainText('La cassa sostituita alle')
    await expect(dialog(page)).toContainText('Un altro dispositivo della cassa può avere ordini')
    const buttons = dialog(page).getByRole('button', { name: /^Non aspettare più/ })
    await expect(buttons).toHaveText([
      /la cassa sostituita alle \d\d:\d\d$/, /l'operatore sostituito alle \d\d:\d\d$/, /l'altro dispositivo della cassa, visto alle \d\d:\d\d$/,
    ])
    for (const button of await buttons.all()) {
      await button.scrollIntoViewIfNeeded()
      // The text, and not only the button, is all inside the window.
      expect(await button.evaluate((element) => {
        const range = document.createRange()
        range.selectNodeContents(element)
        const [text, box, around] = [range, element, element.closest('[role=dialog]')!].map((item) => item.getBoundingClientRect())
        return text!.left >= box!.left && text!.right <= box!.right && text!.bottom <= box!.bottom && box!.right <= around!.right
      })).toBe(true)
    }
    for (const count of [2, 1, 0]) {
      await buttons.first().click()
      await expect(buttons).toHaveCount(count)
    }
    await expect(dialog(page)).not.toContainText('Possono mancare dei dati')
  })
}

test('the admin reads the stock the server has after the count, not the one counted', async ({ page }) => {
  const server = await openAdminCount(page)
  server.soldAfter = 2
  await choose(page)
  await counted(page).fill('7')
  await register(page).click()
  await expect(dialog(page)).toContainText('Salamella: conteggio registrato, ma intanto la giacenza è cambiata e ora è 5.')
  await expect(dialog(page)).not.toContainText('da 10 a 7')
})

test('on a phone what has become of the count is in sight, whatever is said above it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const server = await openAdminCount(page)
  server.cashierSeenAgo = server.operatorSeenAgo = 600_000
  await page.reload()
  await page.getByRole('button', { name: 'Conta i pezzi' }).click()
  await choose(page)
  await expect(dialog(page)).toContainText('La cassa non è in contatto')
  await expect(dialog(page)).toContainText("L'app dell'operatore non è in contatto")
  const alert = dialog(page).getByRole('alert')

  Object.assign(server, { stock: 6, last: 1 })
  await counted(page).fill('5')
  const moves = await watchButton(page)
  await register(page).click()
  await expect(alert).toContainText('Non registrato')
  await expectReadable(alert)

  server.lost = true
  await expect(dialog(page).locator('[inert]')).toHaveCount(0)
  await register(page).click()
  await expect(alert).toContainText('Non sappiamo se il conteggio è registrato')
  await expectReadable(alert)
  expect((await moves()).active).toBe(0)

  server.down = false
  const done = dialog(page).getByText('Salamella: la giacenza ora è 5, come hai contato.')
  await expect(done).toBeVisible({ timeout: 10_000 })
  await expectReadable(done)
})

test('after a lost answer the admin is not told it is registered until the server says so', async ({ page }) => {
  const server = await openAdminCount(page)
  server.lost = true
  await choose(page)
  await counted(page).fill('7')
  await register(page).click()
  await expect(dialog(page).getByRole('alert')).toContainText('Non sappiamo se il conteggio è registrato')
  server.down = false
  await expect(dialog(page)).toContainText('Salamella: la giacenza ora è 7, come hai contato.', { timeout: 10_000 })
  expect(server.received).toHaveLength(1)
})
