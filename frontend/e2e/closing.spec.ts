import { expect, test, type Page } from '@playwright/test'
import { cart, confirmation, nameField, order, tile } from './cashier'
import { made, openKitchen, type Example } from './kitchen'
import { freeDatabase, keepDatabaseBusy } from './offline'

const stock = [{ name: 'Salamella' }]
const openStand = (page: Page, examples: Example[] = []) => openKitchen(page, examples, { stock, role: 'cashier' })
const dialog = (page: Page) => page.getByRole('dialog')
const askToClose = async (page: Page) => {
  await page.getByRole('button', { name: /^Ordini/ }).click()
  await page.getByRole('button', { name: 'Chiudi serata…' }).click()
}
const newEvening = (page: Page) => page.getByRole('heading', { name: 'Apri una nuova serata' })
const slip = (page: Page, number: number) => page.getByRole('heading', { name: `Foglietto n. ${number}` })
const changes = (kitchen: Awaited<ReturnType<typeof openStand>>) => made(kitchen).filter(({ type }) => /^evening/.test(type)).map(({ type, data }) => [type, data.sequence])

test('closing tells what is unfinished, each apart, and goes on all the same; the orders stay in sight', async ({ page }) => {
  const kitchen = await openStand(page, [{}, { status: 'ready' }, { status: 'delivered' }, { status: 'delivered', cancelled: {} }])
  await expect(slip(page, 5)).toBeVisible()
  kitchen.offline = true
  await order(page, 'Salamella', 'Anna')
  await askToClose(page)
  await expect(dialog(page).getByRole('listitem')).toContainText(['3 ordini aperti', '1 ordine da verificare', '1 operazione non ancora inviata'])
  await dialog(page).getByRole('button', { name: 'Torna indietro' }).click()
  await expect(dialog(page)).toBeHidden()

  await askToClose(page)
  await dialog(page).getByRole('button', { name: 'Chiudi lo stesso' }).click()
  await expect(newEvening(page)).toBeVisible()
  await expect(page.getByLabel('Numero del primo foglietto')).toHaveValue('6')

  await page.getByRole('button', { name: /^Ordini/ }).click()
  await expect(page.getByRole('button', { name: 'Aperti 3' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Consegnati 1' })).toBeVisible()
  await expect(page.getByText('altra serata')).toBeHidden()
  await expect(page.getByRole('button', { name: 'Chiudi serata…' })).toBeHidden()
  kitchen.offline = false
  await expect(page.getByText('Operazioni in coda: 0')).toBeVisible({ timeout: 20_000 })
  expect(made(kitchen).map(({ type }) => type)).toEqual(['order.create', 'evening.close'])
})

test('the next evening goes on from the last slip, or from another one', async ({ page }) => {
  const kitchen = await openStand(page, [{}])
  await order(page, 'Salamella', 'Anna')
  await askToClose(page)
  await dialog(page).getByRole('button', { name: 'Chiudi lo stesso' }).click()
  await expect(page.getByLabel('Numero del primo foglietto')).toHaveValue('3')
  await page.getByRole('button', { name: 'Apri serata' }).click()
  await expect(slip(page, 3)).toBeVisible()

  await askToClose(page)
  await dialog(page).getByRole('button', { name: 'Chiudi lo stesso' }).click()
  await page.getByLabel('Numero del primo foglietto').fill('200')
  await page.getByRole('button', { name: 'Apri serata' }).click()
  await expect(slip(page, 200)).toBeVisible()
  await expect.poll(() => changes(kitchen).map(([type]) => type)).toEqual(['evening.close', 'evening.open', 'evening.close', 'evening.open'])
})

test('an evening closed by mistake is reopened after a confirmation, with its numbers', async ({ page }) => {
  const kitchen = await openStand(page, [{}, {}])
  await askToClose(page)
  await dialog(page).getByRole('button', { name: 'Chiudi lo stesso' }).click()
  await page.getByRole('button', { name: "Riapri l'ultima serata…" }).click()
  await expect(dialog(page)).toContainText('Riaprire la serata di venerdì 14 agosto?')
  await expect(dialog(page)).toContainText('con 2 ordini')
  await expect(dialog(page)).toContainText('n. 3')
  await dialog(page).getByRole('button', { name: 'Riapri serata' }).click()
  await expect(slip(page, 3)).toBeVisible()
  await expect.poll(() => changes(kitchen)).toEqual([['evening.close', 1], ['evening.reopen', 2]])
})

test('an order in progress has to be finished first, even if there is only a corrected number', async ({ page }) => {
  await openStand(page)
  await tile(page, 'Salamella').click()
  await askToClose(page)
  await expect(dialog(page)).toContainText("Prima finisci l'ordine in corso")
  await expect(dialog(page).getByRole('button', { name: 'Chiudi serata' })).toBeHidden()
  await dialog(page).getByRole('button', { name: "Vai all'ordine" }).click()
  await expect(cart(page)).toContainText('Salamella')
  await page.getByRole('button', { name: 'Svuota' }).click()
  await dialog(page).getByRole('button', { name: 'Svuota carrello' }).click()

  await cart(page).getByRole('button', { name: /Correggi/ }).click()
  await dialog(page).getByRole('button', { name: '7' }).click()
  await dialog(page).getByRole('button', { name: 'Usa il numero' }).click()
  await askToClose(page)
  await expect(dialog(page)).toContainText("Prima finisci l'ordine in corso")
})

test('closing says that the change of the last order goes away', async ({ page }) => {
  await openStand(page)
  await tile(page, 'Salamella').click()
  await nameField(page).fill('Anna')
  await page.getByRole('button', { name: '10 €', exact: true }).click()
  await page.getByRole('button', { name: 'Conferma ordine' }).click()
  await expect(confirmation(page)).toBeVisible()
  await askToClose(page)
  await expect(dialog(page)).toContainText("Il resto dell'ultimo ordine sparirà")
  await dialog(page).getByRole('button', { name: 'Chiudi lo stesso' }).click()
  await expect(newEvening(page)).toBeVisible()
  await expect(confirmation(page)).toBeHidden()
})

test('closed by another device, an order in progress is found again when there is an evening', async ({ page }) => {
  const kitchen = await openStand(page)
  await tile(page, 'Salamella').click()
  await nameField(page).fill('Anna')
  kitchen.changeEvening('close', 1)
  await expect(page.getByText("L'ordine che stavi facendo non è perso")).toBeVisible()
  await expect(cart(page)).toBeHidden()
  await page.getByRole('button', { name: "Riapri l'ultima serata…" }).click()
  await dialog(page).getByRole('button', { name: 'Riapri serata' }).click()
  await expect(cart(page)).toContainText('Salamella')
  await expect(nameField(page)).toHaveValue('Anna')
  await page.getByRole('button', { name: 'Conferma ordine' }).click()
  await expect(confirmation(page)).toContainText('Anna')

  // The slip and the change stay until the cashier has done with them.
  kitchen.changeEvening('close', 9)
  await page.getByRole('button', { name: /^Ordini/ }).click()
  await expect(page.getByRole('button', { name: 'Chiudi serata…' })).toBeHidden()
  await page.getByRole('button', { name: 'Vendita' }).click()
  await expect(confirmation(page)).toContainText('Anna')
  await page.getByRole('button', { name: 'Nuovo ordine' }).click()
  await expect(newEvening(page)).toBeVisible()
})

for (const question of ['number', 'stock', 'clearing'] as const) {
  test(`closed by another device while the cashier is asked about the ${question}: the question goes away and the cart stays`, async ({ page }) => {
    const kitchen = await openKitchen(page, [{ number: 5 }], { stock: [{ name: 'Salamella', ...(question === 'stock' && { quantity: 2 }) }], role: 'cashier' })
    await tile(page, 'Salamella').click()
    await nameField(page).fill('Anna')
    if (question === 'number') {
      await cart(page).getByRole('button', { name: /Correggi/ }).click()
      await dialog(page).getByRole('button', { name: '5', exact: true }).click()
      await dialog(page).getByRole('button', { name: 'Usa il numero' }).click()
      await page.getByRole('button', { name: 'Conferma ordine' }).click()
    } else if (question === 'stock') await tile(page, 'Salamella').click()
    else await page.getByRole('button', { name: 'Svuota' }).click()
    await expect(dialog(page)).toBeVisible()
    kitchen.changeEvening('close', 1)
    await expect(page.getByText("L'ordine che stavi facendo non è perso")).toBeVisible()
    await expect(dialog(page)).toBeHidden()
    await page.getByRole('button', { name: "Riapri l'ultima serata…" }).click()
    await dialog(page).getByRole('button', { name: 'Riapri serata' }).click()
    await expect(cart(page)).toContainText('Salamella')
    await expect(nameField(page)).toHaveValue('Anna')
    await expect(page.getByText("L'ordine non è stato salvato")).toBeHidden()
    await expect(dialog(page)).toBeHidden()
  })
}

for (const [width, height] of [[390, 844], [810, 1080], [1080, 810]] as const) {
  test(`with the evening closed by another device, a double tap on «Nuovo ordine» asks nothing: ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    const kitchen = await openStand(page)
    await tile(page, 'Salamella').click()
    await nameField(page).fill('Anna')
    await page.getByRole('button', { name: 'Conferma ordine' }).click()
    kitchen.changeEvening('close', 1)
    await page.getByRole('button', { name: /^Ordini/ }).click()
    await expect(page.getByRole('button', { name: 'Chiudi serata…' })).toBeHidden()
    await page.getByRole('button', { name: 'Vendita' }).click()
    const next = page.getByRole('button', { name: 'Nuovo ordine' })
    await next.scrollIntoViewIfNeeded()
    const box = (await next.boundingBox())!
    await next.click()
    await expect(newEvening(page)).toBeVisible()
    // On whatever has come there, all over the place of the button.
    for (const part of [0.1, 0.5, 0.9]) await page.mouse.click(box.x + box.width / 2, box.y + box.height * part)
    await page.waitForTimeout(300)
    await expect(dialog(page)).toBeHidden()
    await expect(newEvening(page)).toBeVisible()
  })
}

test('one of each is said in the singular', async ({ page }) => {
  const kitchen = await openStand(page, [{}])
  await expect(slip(page, 2)).toBeVisible()
  kitchen.offline = true
  await askToClose(page)
  await expect(dialog(page)).toContainText('1 ordine apertoSi vede ancora')
  await dialog(page).getByRole('button', { name: 'Chiudi lo stesso' }).click()
  await page.getByRole('button', { name: "Riapri l'ultima serata…" }).click()
  await expect(dialog(page)).toContainText('con 1 ordine.')
  await dialog(page).getByRole('button', { name: 'Riapri serata' }).click()
  await expect(slip(page, 2)).toBeVisible()
  await askToClose(page)
  await expect(dialog(page)).toContainText('2 operazioni non ancora inviatePartono da sole')
})

test('what is confirmed is what has been read, and the window goes away if another device closes first', async ({ page }) => {
  const kitchen = await openStand(page, [{}])
  await askToClose(page)
  await expect(dialog(page)).toContainText('1 ordine aperto')
  kitchen.create(2)
  await expect(dialog(page)).toContainText('2 ordini aperti')
  await expect(dialog(page).locator('[inert]')).toHaveCount(1)
  await expect(dialog(page).locator('[inert]')).toHaveCount(0)
  kitchen.changeEvening('close', 1)
  await expect(dialog(page)).toBeHidden()
  expect(changes(kitchen)).toEqual([])
})

test('double taps neither close at once nor open what comes next', async ({ page }) => {
  const kitchen = await openStand(page)
  await expect(slip(page, 1)).toBeVisible()
  await page.getByRole('button', { name: /^Ordini/ }).click()
  await page.getByRole('button', { name: 'Chiudi serata…' }).dblclick()
  // Outside the window too.
  await page.mouse.click(5, 400)
  await expect(dialog(page)).toBeVisible()
  await dialog(page).getByRole('button', { name: 'Chiudi serata' }).click()
  await expect(newEvening(page)).toBeVisible()
  const box = (await page.getByRole('button', { name: 'Apri serata' }).boundingBox())!
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  await page.waitForTimeout(300)
  await expect(newEvening(page)).toBeVisible()
  await expect.poll(() => changes(kitchen)).toEqual([['evening.close', 1]])
})

test('if the device does not answer, the window says that nobody knows yet', async ({ page }) => {
  await openStand(page)
  await askToClose(page)
  await expect(dialog(page)).toContainText('Nessun ordine in sospeso')
  await keepDatabaseBusy(page)
  await dialog(page).getByRole('button', { name: 'Chiudi serata' }).click()
  await expect(dialog(page).getByRole('alert')).toContainText('Sto ancora salvando')
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toBeVisible()
  await freeDatabase(page)
  await expect(newEvening(page)).toBeVisible()
})

test('the operator goes on with the open orders of a closed evening', async ({ page }) => {
  const kitchen = await openKitchen(page, [{}], { stock })
  await expect(page.getByRole('button', { name: 'Inizia il n. 1' })).toBeVisible()
  kitchen.changeEvening('close', 1)
  await page.waitForTimeout(3500)
  await page.getByRole('button', { name: 'Inizia il n. 1' }).click()
  await expect(page.getByRole('button', { name: 'È pronto' })).toBeVisible()
  await expect.poll(() => made(kitchen).map(({ type }) => type)).toContain('order.status')
})

for (const [name, width, height] of [['wide', 1080, 810], ['tall', 810, 1080], ['phone', 390, 844]] as const) {
  test(`nothing is cut off, and every button can be touched: ${name}`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    const kitchen = await openStand(page, [{}, { status: 'delivered', cancelled: {} }])
    kitchen.refuse = true
    await page.getByRole('button', { name: /^Ordini/ }).click()
    const shoot = (step: string) => process.env.SHOTS && page.screenshot({ path: `${process.env.SHOTS}/${name}-${step}.png` })
    const fits = async () => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
      for (const button of await page.getByRole('button').filter({ hasText: /serata|indietro|stesso/i }).all()) {
        const box = (await button.boundingBox())!
        expect(box.height).toBeGreaterThanOrEqual(48)
        expect(box.x + box.width).toBeLessThanOrEqual(width)
      }
    }
    const ask = page.getByRole('button', { name: 'Chiudi serata…' })
    await ask.scrollIntoViewIfNeeded()
    await fits()
    await shoot('orders')
    await ask.click()
    await expect(dialog(page).getByRole('listitem')).toHaveCount(2)
    await expect(dialog(page).locator('[inert]')).toHaveCount(0)
    await fits()
    await shoot('close')
    await dialog(page).getByRole('button', { name: 'Chiudi lo stesso' }).click()
    await expect(newEvening(page)).toBeVisible()
    await expect(dialog(page)).toBeHidden()
    await fits()
    await shoot('closed')
    await page.getByRole('button', { name: "Riapri l'ultima serata…" }).click()
    await expect(dialog(page).locator('[inert]')).toHaveCount(0)
    await fits()
    await shoot('reopen')
  })
}
