import { expect, test, type Page } from '@playwright/test'
import { closeOtherDevices, openAdmin } from './admin'
import { cards, cart, confirmButton, nameField, notice, openCashier, openOperator, order, tile, unique } from './cashier'
import { made, openKitchen, type Example } from './kitchen'
import { freeDatabase, keepDatabaseBusy, readyOffline } from './offline'

test.afterEach(closeOtherDevices)

const PRODUCT = 'Salamella'
const LONG = 'Massimiliano Bartolomeo della Rovere Con'
const DEVICES = Object.entries({ iPad: { width: 1080, height: 810 }, 'upright iPad': { width: 810, height: 1080 }, iPhone: { width: 390, height: 844 } })

const openStand = (page: Page, orders: Example[]) => openKitchen(page, orders, { stock: [{ name: PRODUCT, quantity: 30 }], role: 'cashier' })
const rows = (page: Page) => page.getByRole('region', { name: 'Ordini della serata' }).getByRole('listitem')
/** The one on top: those behind it are hidden from everybody, and one going away is no longer there. */
const dialog = (page: Page) => page.getByRole('dialog').and(page.locator('[data-state=open]'))
const button = (page: Page, name: string | RegExp) => dialog(page).getByRole('button', { name, exact: true })
const cancelButton = (page: Page) => button(page, "Annulla l'ordine")
const tab = (page: Page, name: string) => page.getByRole('region', { name: 'Ordini della serata' }).getByRole('button', { name: new RegExp(`^${name}`) })
const toList = (page: Page) => page.getByRole('button', { name: /^Ordini/ }).click()
async function openDetail(page: Page, text: string) {
  await rows(page).filter({ hasText: text }).getByRole('button').click()
  await expect(dialog(page)).toContainText(text)
}
const askToCancel = (page: Page) => button(page, "Annulla l'ordine…").click()
/** What this device has sent about cancelled orders. */
const sent = (kitchen: Awaited<ReturnType<typeof openKitchen>>) =>
  made(kitchen).filter(({ type }) => type === 'order.cancel' || type === 'order.resolve').map(({ type, data: { order_id: _, ...data } }) => ({ type, ...data }))

for (const [device, viewport] of DEVICES) {
  test(`on ${device} an order nobody has started is cancelled after asking, and its pieces go back`, async ({ page }) => {
    await page.setViewportSize(viewport)
    const kitchen = await openStand(page, [{ number: 57, customer: LONG, lines: [[PRODUCT, 2]] }, { number: 58 }])
    await expect(tile(page, PRODUCT)).toContainText('27 pz')
    await toList(page)
    await openDetail(page, LONG)
    // A nervous finger does not get past the question, nor does one on the background close it.
    await button(page, "Annulla l'ordine…").dblclick()
    await expect(dialog(page)).toContainText("Annullare l'ordine n. 57")
    await page.mouse.click(5, 5)
    await expect(button(page, 'Sì, tornano a scorta')).toHaveAttribute('aria-pressed', 'true')
    await expect(dialog(page)).toContainText("Proposta: sì, l'operatore non ha ancora iniziato a prepararlo.")
    await expect(dialog(page)).toContainText('Ritira il foglietto n. 57 e restituisci 10,00 €.')
    // The keyboard does not cover the question by itself.
    expect(await page.evaluate(() => document.activeElement!.matches('input'))).toBe(false)
    for (const item of await dialog(page).getByRole('button').all()) expect((await item.boundingBox())!.height).toBeGreaterThanOrEqual(48)
    expect(sent(kitchen)).toEqual([])

    await dialog(page).getByLabel('Motivo').fill('Ha cambiato idea')
    await cancelButton(page).dblclick()
    await expect(dialog(page)).toContainText('Annullato')
    await expect(dialog(page)).toContainText('Motivo: Ha cambiato idea')
    await expect(button(page, "Annulla l'ordine…")).toHaveCount(0)
    await expect.poll(() => sent(kitchen)).toEqual([{ type: 'order.cancel', restock: true, reason: 'Ha cambiato idea' }])
    await button(page, 'Chiudi').last().click()

    await expect(tab(page, 'Aperti')).toContainText('1')
    await tab(page, 'Annullati').click()
    await expect(rows(page)).toHaveText([/57.*Annullato/])
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(viewport.width)
    await page.getByRole('button', { name: 'Vendita' }).click()
    await expect(tile(page, PRODUCT)).toContainText('29 pz')
  })

  test(`on ${device} the operator cannot miss a cancelled order, and confirms it`, async ({ page }) => {
    await page.setViewportSize(viewport)
    const kitchen = await openKitchen(page, [{ customer: LONG }, { status: 'preparing' }, { status: 'ready' }, { status: 'delivered' }, {}])
    const start = page.getByRole('button', { name: 'Inizia il n. 1' })
    await expect(start).toBeVisible()
    const alarm = page.getByRole('button', { name: /^Guarda/ }).filter({ visible: true })
    for (const [number, reason] of [[1, 'Troppa attesa'], [2], [3], [4]] as [number, string?][]) kitchen.cancel(number, { reason })
    await expect(alarm).toBeVisible({ timeout: 5000 })
    await expect(start).toHaveCount(0)
    await expect(page.getByRole('alert')).toContainText('n. 1, n. 2, n. 3, n. 4')
    await expect(cards(page, LONG)).toContainText('Non prepararlo')
    await expect(cards(page, LONG)).toContainText('Troppa attesa')
    // It is no work any more.
    if (device !== 'iPad') await page.getByRole('button', { name: 'Da preparare' }).click()
    await expect(page.getByRole('region', { name: 'Da preparare' }).getByRole('listitem')).toHaveText([/1\s*×\s*Salamella/])

    // Closing the app is not a way to have seen it.
    await page.reload()
    for (const [left, text] of [[4, 'Non prepararlo'], [3, 'Non prepararlo'], [2, 'Non consegnarlo'], [1, 'Era già stato consegnato']] as const) {
      await expect(page.getByText(left === 1 ? '1 annullato' : `${left} annullati`).filter({ visible: true })).toBeVisible()
      await page.waitForTimeout(600)
      await alarm.click()
      const card = page.locator('ol > li').filter({ hasText: text }).filter({ has: page.getByRole('button', { name: /^Ho visto/ }) }).filter({ visible: true })
      await expect(card.first()).toBeInViewport()
      const seen = card.getByRole('button', { name: `Ho visto che il n. ${5 - left} è annullato` })
      await expect(async () => {
        if (await seen.isVisible()) await seen.click({ timeout: 1000 })
        await expect(seen).toBeHidden({ timeout: 700 })
      }).toPass()
    }
    await expect(alarm).toHaveCount(0)
    await page.reload()
    await expect(page.getByRole('button', { name: /^Conclusi/ })).toContainText('4')
    await expect(alarm).toHaveCount(0)
    // It is no state of the preparation.
    expect(made(kitchen).filter(({ type }) => type !== 'order.received')).toEqual([])
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(viewport.width)
  })
}

test('what is asked follows what is known, nothing moves, and only what was on the screen is saved', async ({ page }) => {
  const kitchen = await openStand(page, [{ number: 57 }])
  await toList(page)
  await openDetail(page, 'Cliente 1')
  await askToCancel(page)
  await expect(button(page, 'Sì, tornano a scorta')).toHaveAttribute('aria-pressed', 'true')
  await page.waitForTimeout(900)
  const places = () => Promise.all([cancelButton(page).boundingBox(), button(page, 'Torna indietro').boundingBox(), dialog(page).getByLabel('Motivo').boundingBox()])
  const before = await places()

  kitchen.offline = true
  await expect(dialog(page)).toContainText("Proposta: no, senza rete non si sa se l'operatore ha già iniziato.", { timeout: 6000 })
  await expect(button(page, 'No')).toHaveAttribute('aria-pressed', 'true')
  expect(await places()).toEqual(before)
  // Chosen by hand, it stays.
  await button(page, 'Sì, tornano a scorta').click()
  kitchen.status(1, 'preparing')
  kitchen.offline = false
  await expect(dialog(page)).toContainText("l'operatore lo sta già preparando", { timeout: 20_000 })
  await expect(button(page, 'Sì, tornano a scorta')).toHaveAttribute('aria-pressed', 'true')

  kitchen.status(1, 'delivered', 6)
  await expect(dialog(page)).toContainText('È già stato consegnato.', { timeout: 6000 })
  expect(await places()).toEqual(before)
  await expect(cancelButton(page)).toBeDisabled()
  await button(page, 'Soldi restituiti').click()
  await expect(dialog(page)).toContainText("I 5,00 € sono tornati al cliente: non contano nell'incasso.")
  await cancelButton(page).click()
  await expect(dialog(page)).toContainText('Soldi restituiti:')
  await expect.poll(() => sent(kitchen)).toEqual([{ type: 'order.cancel', restock: false, money: 'refunded' }])
  // The money is known: nothing to verify.
  await expect(page.getByText('da verificare')).toHaveCount(0)
})

test('an order still in the queue can be cancelled, and the cashier is told to warn the operator aloud', async ({ page }) => {
  const kitchen = await openStand(page, [])
  await expect(tile(page, PRODUCT)).toBeVisible()
  kitchen.offline = true
  await order(page, PRODUCT, 'Anna')
  await toList(page)
  await openDetail(page, 'Anna')
  await askToCancel(page)
  await expect(button(page, 'No')).toHaveAttribute('aria-pressed', 'true')
  await cancelButton(page).click()
  await expect(dialog(page)).toContainText("L'annullamento non è ancora partito: avvisa l'operatore a voce o mostragli il QR.")
  kitchen.offline = false
  await expect(dialog(page)).toContainText("L'annullamento è sul server", { timeout: 15_000 })
  expect(made(kitchen).map(({ type }) => type)).toEqual(['order.create', 'order.cancel'])
})

test('an order to verify is told everywhere, is closed by saying where the money is, and lapses if the delivery was a mistake', async ({ page }) => {
  const kitchen = await openStand(page, [
    { number: 57, customer: 'Anna', status: 'delivered', cancelled: { restock: true } },
    { number: 58, customer: 'Bea', status: 'delivered', cancelled: {} },
  ])
  await expect(tile(page, PRODUCT)).toContainText('29 pz')
  await expect(page.getByRole('button', { name: /^Ordini/ })).toContainText('2 da verificare')
  await toList(page)
  await tab(page, 'Annullati').click()
  await expect(rows(page)).toHaveText([/Da verificare/, /Da verificare/])
  await openDetail(page, 'Anna')
  await button(page, 'Verifica i soldi').dblclick()
  await expect(dialog(page)).toContainText('I prodotti tornati a scorta verranno tolti di nuovo.')
  await expect(button(page, 'Conferma')).toBeDisabled()
  await button(page, 'Soldi incassati').click()
  await button(page, 'Conferma').dblclick()
  await expect(dialog(page)).toContainText("i 5,00 € contano nell'incasso")
  await expect.poll(() => sent(kitchen)).toEqual([{ type: 'order.resolve', money: 'kept' }])
  await button(page, 'Chiudi').last().click()
  await expect(tab(page, 'Annullati')).toContainText('1 da verificare')

  // The operator corrects the other one while the cashier is answering.
  await openDetail(page, 'Bea')
  await button(page, 'Verifica i soldi').click()
  await button(page, 'Soldi incassati').click()
  kitchen.status(2, 'ready')
  await expect(dialog(page)).toContainText("non c'è più niente da verificare", { timeout: 6000 })
  await expect(button(page, 'Conferma')).toBeHidden()
  await button(page, 'Chiudi').click()
  await expect(dialog(page)).toContainText('Ritira il foglietto n. 58')
  await button(page, 'Chiudi').last().click()
  await expect(tab(page, 'Annullati')).not.toContainText('da verificare')
  expect(sent(kitchen)).toHaveLength(1)
  await page.getByRole('button', { name: 'Vendita' }).click()
  await expect(tile(page, PRODUCT)).toContainText('28 pz')
})

test('a cancelled order is done again with a new slip, at the prices of now, but never over another one', async ({ page }) => {
  await openStand(page, [{ number: 57, customer: 'Anna', note: 'Senza cipolla', cancelled: {}, lines: [[PRODUCT, 2]] }])
  await tile(page, PRODUCT).click()
  await toList(page)
  await tab(page, 'Annullati').click()
  await openDetail(page, 'Anna')
  await expect(button(page, "Rifai l'ordine")).toBeDisabled()
  await expect(dialog(page)).toContainText("finisci o svuota prima l'ordine in corso")
  await button(page, 'Chiudi').last().click()
  await page.getByRole('button', { name: 'Vendita' }).click()
  await nameField(page).fill('Bea')
  await confirmButton(page).click()

  // The confirmation is over anyway.
  await toList(page)
  await tab(page, 'Annullati').click()
  await openDetail(page, 'Anna')
  await button(page, "Rifai l'ordine").click()
  await expect(nameField(page)).toHaveValue('Anna')
  await expect(page.getByLabel('Nota')).toHaveValue('Senza cipolla')
  // It was sold at 5,00.
  await page.waitForTimeout(800)
  await notice(page).getByRole('button', { name: 'Ho visto' }).click()
  await expect(cart(page)).toContainText('11,00 €')
  await expect(cart(page)).toContainText('n. 59')
})

test('while the order becomes cancelled, a tap meant to start it confirms nothing', async ({ page }) => {
  const kitchen = await openKitchen(page, [{}, {}])
  const box = (await page.getByRole('button', { name: 'Inizia il n. 1' }).boundingBox())!
  kitchen.cancel(1)
  const card = cards(page, 'Cliente 1')
  await expect(card).toContainText('Annullato', { timeout: 5000 })
  const seen = card.getByRole('button', { name: /^Ho visto/ })
  await expect(seen).toHaveAttribute('aria-disabled', 'true')
  await page.mouse.click(box.x + box.width * 0.75, box.y + box.height / 2)
  await seen.evaluate((button: HTMLElement) => button.click())
  await page.waitForTimeout(100)
  await expect(seen).toBeVisible()
  await expect(seen).not.toHaveAttribute('aria-disabled', 'true')
  await seen.click()
  await expect(card).toHaveCount(0)
})

for (const [name, side, known] of [['Ho visto', 0.75, true], ["L'ho già consegnato", 0.25, true], ['Ho visto', 0.75, false], ["L'ho già consegnato", 0.25, false]] as const) {
  test(`a second tap in the same place never presses «${name}» of a cancelled order that has slid there, ${known ? 'already known' : 'just cancelled'}`, async ({ page }) => {
    const long: Example = { lines: [['Uno', 1], ['Due', 1], ['Tre', 1]] }
    const kitchen = await openKitchen(page, [long, known ? { cancelled: {}, lines: [['Uno', 1]] } : {}, { status: 'preparing' }])
    const start = page.getByRole('button', { name: 'Inizia il n. 1' })
    if (!known) {
      kitchen.cancel(2)
      await expect(cards(page, 'Cliente 2')).toContainText('Annullato', { timeout: 5000 })
    }
    await expect(page.getByRole('button', { name: /^Ho visto/ })).not.toHaveAttribute('aria-disabled', 'true')
    const box = (await start.boundingBox())!
    const [x, y] = [box.x + box.width * side, box.y + box.height / 2]
    await page.mouse.click(x, y)
    await page.waitForTimeout(420)
    // It has to be the button that is there now, or the tap would prove nothing.
    expect(await page.evaluate(([x, y]) => document.elementFromPoint(x!, y!)?.closest('button')?.textContent, [x, y])).toContain(name)
    await page.mouse.click(x, y)
    // The card of an order that has not moved answers at once.
    await page.getByRole('button', { name: 'È pronto il n. 3' }).click({ timeout: 300 })
    await expect(page.getByRole('region', { name: 'Pronti' })).toContainText('Cliente 3', { timeout: 400 })
    await page.waitForTimeout(900)
    await expect(cards(page, 'Cliente 2')).toContainText('Non prepararlo')
    await expect(page.getByRole('button', { name: /^Ho visto/ })).toBeVisible()
    expect(made(kitchen).filter(({ type }) => type === 'order.status').map(({ data }) => data.status)).toEqual(['preparing', 'ready'])
  })
}

/** For how long, from when this text is on the screen, the button cannot be pressed. */
const waitOf = (page: Page, text: string, name: string) =>
  page.evaluate(
    ([text, name]) =>
      new Promise<number>((resolve) => {
        let from = 0
        const look = () => {
          const button = [...document.querySelectorAll('button')].find(({ textContent }) => textContent!.startsWith(name!))
          const shown = document.body.innerText.includes(text!)
          if (shown && !from) from = performance.now()
          if (shown && button && !button.closest('[inert], [aria-disabled="true"]')) resolve(performance.now() - from)
          else requestAnimationFrame(look)
        }
        look()
      }),
    [text, name],
  )

test('an order that becomes cancelled where it is has to be read for a second', async ({ page }) => {
  const kitchen = await openKitchen(page, [{}])
  await expect(page.getByRole('button', { name: 'Inizia il n. 1' })).toBeVisible()
  const wait = waitOf(page, 'Non prepararlo', 'Ho visto')
  kitchen.cancel(1)
  expect(await wait).toBeGreaterThan(850)
})

test('what changes in the window that cancels has to be read before it can be confirmed', async ({ page }) => {
  const kitchen = await openStand(page, [{ number: 57 }])
  await toList(page)
  await openDetail(page, 'Cliente 1')
  await askToCancel(page)
  await expect(dialog(page)).toContainText('Proposta: sì')
  await page.waitForTimeout(900)
  const wait = waitOf(page, "l'operatore lo sta già preparando", 'Torna indietro')
  kitchen.status(1, 'preparing')
  expect(await wait).toBeGreaterThan(600)
})

test('a server that does not answer is soon taken for one that is not there', async ({ page }) => {
  const kitchen = await openStand(page, [{ number: 57 }])
  await toList(page)
  await openDetail(page, 'Cliente 1')
  await askToCancel(page)
  await expect(button(page, 'Sì, tornano a scorta')).toHaveAttribute('aria-pressed', 'true')
  kitchen.silent = true
  // The next attempt and the 3 seconds it is given, while the attempt itself goes on for 10.
  await expect(button(page, 'No')).toHaveAttribute('aria-pressed', 'true', { timeout: 7500 })
  await expect(dialog(page)).toContainText('senza rete')
  kitchen.silent = false
  await expect(button(page, 'Sì, tornano a scorta')).toHaveAttribute('aria-pressed', 'true', { timeout: 15_000 })
})

for (const [device, viewport] of DEVICES) {
  test(`on ${device} the cashier is told that what is said of the money is for good, and nothing moves`, async ({ page }) => {
    await page.setViewportSize(viewport)
    const kitchen = await openStand(page, [{ number: 57 }, { number: 58, status: 'delivered', cancelled: { restock: true } }])
    await toList(page)
    await openDetail(page, 'Cliente 1')
    await askToCancel(page)
    await page.waitForTimeout(900)
    const places = () => Promise.all([cancelButton(page).boundingBox(), dialog(page).getByLabel('Motivo').boundingBox()])
    const before = await places()
    kitchen.status(1, 'delivered')
    await expect(dialog(page)).toContainText("L'annullamento e la scelta sui soldi non si possono più cambiare.", { timeout: 6000 })
    expect(await places()).toEqual(before)
    await page.waitForTimeout(800)
    await button(page, 'Torna indietro').click()
    await page.waitForTimeout(600)
    await button(page, 'Chiudi').last().click()
    await tab(page, 'Annullati').click()
    await openDetail(page, 'Cliente 2')
    await button(page, 'Verifica i soldi').click()
    await expect(dialog(page)).toContainText('Dopo la conferma questa scelta non si può più cambiare.')
    await button(page, 'Soldi restituiti').click()
  })
}

test('with no evening open, doing an order again asks to open one, and speaks of no order in progress', async ({ page }) => {
  await openKitchen(page, [{ number: 57, cancelled: {}, status: 'delivered' }], { role: 'cashier', evening: false })
  await expect(page.getByRole('heading', { name: 'Apri la serata' })).toBeVisible()
  await toList(page)
  await tab(page, 'Annullati').click()
  await openDetail(page, 'Cliente 1')
  await expect(dialog(page)).toContainText('Per rifarlo apri prima una serata in «Vendita».')
  await expect(dialog(page)).not.toContainText('ordine in corso')
  await expect(button(page, "Rifai l'ordine")).toBeDisabled()
})

test('the operator can say that a cancelled order had been handed over, and correct it', async ({ page }) => {
  const kitchen = await openKitchen(page, [{ status: 'ready' }])
  kitchen.cancel(1)
  const given = page.getByRole('button', { name: "L'ho già consegnato (n. 1)" })
  await expect(given).toBeVisible({ timeout: 5000 })
  await expect(given).not.toHaveAttribute('aria-disabled', 'true')
  await given.click()
  await page.getByRole('button', { name: /^Conclusi/ }).click()
  await expect(cards(page, 'Cliente 1')).toContainText('Era già stato consegnato')
  await page.waitForTimeout(700)
  await page.getByRole('button', { name: 'Non è vero, è ancora qui (n. 1)' }).click()
  await expect(cards(page, 'Cliente 1')).toContainText('Non consegnarlo')
  await expect.poll(() => made(kitchen).filter(({ type }) => type === 'order.status').map(({ data }) => data.status)).toEqual(['delivered', 'ready'])
})

test('if the device is slow, the window says so and stays, and cancels once', async ({ page }) => {
  const kitchen = await openStand(page, [{ number: 57 }])
  await toList(page)
  await openDetail(page, 'Cliente 1')
  await askToCancel(page)
  await expect(button(page, 'Sì, tornano a scorta')).toBeVisible()
  await page.waitForTimeout(800)
  await keepDatabaseBusy(page)
  await cancelButton(page).click()
  await expect(dialog(page).getByRole('alert')).toContainText('Sto ancora salvando: aspetta.', { timeout: 6000 })
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toContainText("Annullare l'ordine n. 57")
  await freeDatabase(page)
  await expect(dialog(page)).toContainText('Ritira il foglietto n. 57')
  await expect.poll(() => sent(kitchen)).toHaveLength(1)
})

// Scenario 5 of the spec.
test('cancelled by the cashier while the operator delivers it, both with no network, an order is to verify and is closed once', async ({ page, browser }) => {
  test.setTimeout(60_000)
  const product = unique('Crescentina')
  const customer = unique('Ivo')
  await (await openAdmin(browser)).addProduct(product, 700, { initial_quantity: 20 })
  await openCashier(page)
  await order(page, product, customer)
  const operator = await openOperator(browser)
  await expect(tile(page, product)).toContainText('19 pz')
  const card = cards(operator, customer)
  await expect(card).toBeVisible({ timeout: 10_000 })
  await Promise.all([readyOffline(page), readyOffline(operator)])

  await Promise.all([page.context().setOffline(true), operator.context().setOffline(true)])
  await toList(page)
  // The other tests leave more orders than the list shows at first.
  await page.getByLabel('Cerca un ordine per numero o nome').fill(customer)
  await openDetail(page, customer)
  await askToCancel(page)
  await button(page, 'Sì, tornano a scorta').click()
  await cancelButton(page).click()
  await expect(dialog(page)).toContainText('I prodotti sono tornati a scorta.')
  await button(page, 'Chiudi').last().click()
  for (const [name, left] of [['Inizia', 'È pronto'], ['È pronto', 'Consegna tutto'], ['Consegna tutto', null]] as const) {
    const next = left ? card.getByRole('button', { name: left }) : operator.getByText('ora «Consegnato»')
    await expect(async () => {
      if (!(await next.isVisible())) await card.getByRole('button', { name }).click({ timeout: 1000 })
      await expect(next).toBeVisible({ timeout: 700 })
    }).toPass()
  }

  await Promise.all([page.context().setOffline(false), operator.context().setOffline(false)])
  const row = rows(page).filter({ hasText: customer })
  await expect(row).toContainText('Da verificare', { timeout: 20_000 })
  await expect(operator.getByRole('alert').filter({ hasText: 'Ordini annullati da guardare' })).toHaveCount(1, { timeout: 20_000 })
  await operator.getByRole('button', { name: /^Conclusi/ }).click()
  await expect(card).toContainText('Era già stato consegnato')

  await row.getByRole('button').click()
  await button(page, 'Verifica i soldi').click()
  await button(page, 'Soldi restituiti').click()
  await button(page, 'Conferma').click()
  await expect(dialog(page)).toContainText('I prodotti erano tornati a scorta e sono stati tolti di nuovo.')
  await button(page, 'Chiudi').last().click()
  await expect(row).toContainText('Annullato')

  // Another cashier, who only knows what the server says.
  const other = await (await browser.newContext()).newPage()
  await openCashier(other)
  await expect(tile(other, product)).toContainText('19 pz')
  await toList(other)
  await other.getByLabel('Cerca un ordine per numero o nome').fill(customer)
  await expect(rows(other)).toContainText('Annullato')
  await openDetail(other, customer)
  await expect(dialog(other)).toContainText('Soldi restituiti:')
})
