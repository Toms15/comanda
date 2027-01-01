import { expect, test, type Locator, type Page } from '@playwright/test'
import { cart, confirmation, confirmButton, confirmedNumber, nameField, notice, tile } from './cashier'
import { openKitchen, type Example, type Stocked } from './kitchen'
import { freeDatabase, keepDatabaseBusy } from './offline'

const PRODUCT = 'Salamella'
const slip = (page: Page) => cart(page).getByRole('button', { name: /Foglietto n\./ })
const pad = (page: Page) => page.getByRole('dialog', { name: 'Numero del foglietto' })
const question = (page: Page) => page.getByRole('dialog', { name: /è già di/ })
const useIt = (page: Page) => pad(page).getByRole('button', { name: 'Usa il numero' })
const shareIt = (page: Page) => question(page).getByRole('button', { name: 'Usa lo stesso' })

const openStand = (page: Page, orders: Example[] = [], stock: Stocked[] = [{ name: PRODUCT }]) => openKitchen(page, orders, { stock, role: 'cashier' })

async function type(page: Page, number: string) {
  for (const digit of number) await pad(page).getByRole('button', { name: digit, exact: true }).click()
}
async function correct(page: Page, number: string) {
  await slip(page).click()
  await type(page, number)
  await useIt(page).click()
  await expect(pad(page)).toBeHidden()
}
async function fill(page: Page, customer: string) {
  await tile(page, PRODUCT).click()
  await nameField(page).fill(customer)
}
async function finish(page: Page, number: string) {
  await expect(confirmation(page)).toBeVisible()
  expect(await confirmedNumber(page)).toBe(number)
  await page.getByRole('button', { name: 'Nuovo ordine' }).click()
}
const places = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('main button, main input, main h2')].map((item) => {
      const { x, y, width, height } = item.getBoundingClientRect()
      return [x, y, width, height]
    }),
  )
/** On whatever is in the middle of it, as a finger that does not look. */
const tapThere = (item: Locator, times: number) =>
  item.evaluate(async (element, times) => {
    const { x, y, width, height } = element.getBoundingClientRect()
    for (let i = 0; i < times; i++) {
      const target = document.elementFromPoint(x + width / 2, y + height / 2)!
      for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
        target.dispatchEvent(new (type.startsWith('pointer') ? PointerEvent : MouseEvent)(type, { bubbles: true, cancelable: true }))
      }
      await new Promise((done) => setTimeout(done, 80))
    }
  }, times)

test('the cashier corrects the number on the keypad, and the next orders go on from there, offline and after a reload', async ({ page }) => {
  const kitchen = await openStand(page, [{ number: 57 }])
  await expect(slip(page)).toContainText('58')
  kitchen.offline = true
  await slip(page).click()
  expect(await page.evaluate(() => document.activeElement!.matches('input'))).toBe(false)
  for (const key of await pad(page).getByRole('button').all()) {
    const { width, height } = (await key.boundingBox())!
    expect(Math.min(width, height)).toBeGreaterThanOrEqual(48)
  }
  await type(page, '1')
  await useIt(page).click()
  await expect(slip(page)).toContainText('corretto')
  await expect(cart(page)).toContainText('Al posto del n. 58, quello proposto.')
  await fill(page, 'Anna')
  await confirmButton(page).click()
  await finish(page, '1')

  await expect(slip(page)).toContainText('2')
  await expect(slip(page)).not.toContainText('corretto')
  await page.reload()
  await expect(slip(page)).toHaveText(/Foglietto n\.\s*2$/)
  await fill(page, 'Bruno')
  await confirmButton(page).click()
  await finish(page, '2')
})

test('what is not a number of a slip is explained, nothing moves, and it is easy to give up', async ({ page }) => {
  await openStand(page, [{ number: 57 }])
  await slip(page).click()
  // Once the window has stopped opening.
  await useIt(page).click({ trial: true })
  const place = await useIt(page).boundingBox()
  const problem = pad(page).getByRole('alert')
  await useIt(page).click()
  await expect(problem).toHaveText('Scrivi il numero stampato sul foglietto.')
  await type(page, '0')
  await expect(problem).toHaveCount(0)
  await useIt(page).click()
  await expect(problem).toContainText('si parte da 1')
  await type(page, '0999999')
  await expect(pad(page).getByLabel('Numero scritto')).toHaveText('999999')
  await type(page, '9')
  await expect(problem).toHaveText('Il numero più alto possibile è 999999.')
  await expect(pad(page).getByLabel('Numero scritto')).toHaveText('999999')
  expect(await useIt(page).boundingBox()).toEqual(place)
  await pad(page).getByRole('button', { name: "Cancella l'ultima cifra" }).click()
  await expect(pad(page).getByLabel('Numero scritto')).toHaveText('99999')

  await pad(page).getByRole('button', { name: 'Annulla' }).click()
  await expect(slip(page)).toHaveText(/Foglietto n\.\s*58$/)
  // The highest one fits, and the proposed one is no correction.
  await correct(page, '999999')
  const [button, clear] = [(await slip(page).boundingBox())!, (await cart(page).getByRole('button', { name: 'Svuota' }).boundingBox())!]
  expect(button.x + button.width).toBeLessThanOrEqual(clear.x)
  await correct(page, '58')
  await expect(slip(page)).not.toContainText('corretto')
})

test('a correction that is given up with its order never reaches the next one', async ({ page }) => {
  await openStand(page, [{ number: 57 }])
  await correct(page, '7')
  await cart(page).getByRole('button', { name: 'Svuota carrello' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('Il numero corretto non vale più: il foglietto torna al n. 58.')
  await dialog.getByRole('button', { name: 'Svuota carrello' }).click()
  await expect(slip(page)).toHaveText(/Foglietto n\.\s*58$/)

  await correct(page, '7')
  await page.reload()
  await expect(slip(page)).toHaveText(/Foglietto n\.\s*58$/)
})

test('a number of an open order is used only after answering, once for each of those orders', async ({ page }) => {
  const kitchen = await openStand(page, [{ number: 8, customer: 'Mario', status: 'preparing' }, { number: 9, customer: 'Zoë', status: 'ready' }])
  await correct(page, '8')
  await expect(cart(page)).toContainText('È diMario(in preparazione)')
  await fill(page, 'Anna')
  // From inside the page: on a slow machine the key would get there when it is right that it closes the window.
  await page.evaluate(() => {
    new MutationObserver((_, observer) => {
      if (!document.querySelector('[role=dialog]')) return
      observer.disconnect()
      setTimeout(() => {
        document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
        document.title = 'premuto'
      }, 100)
    }).observe(document.body, { subtree: true, childList: true })
  })
  await confirmButton(page).click()
  await expect(question(page)).toContainText('Mario in preparazione')
  await expect(page).toHaveTitle('premuto')
  await expect(question(page)).toBeVisible()
  await expect(shareIt(page)).toBeEnabled()
  await expect.poll(async () => (await page.keyboard.press('Escape'), await question(page).isVisible())).toBe(false)
  await expect(confirmation(page)).toHaveCount(0)

  // Another customer with the same number arrives after the answer, which was only about Mario.
  await confirmButton(page).click()
  await expect(question(page)).toBeVisible()
  kitchen.create(8)
  await expect(cart(page)).toContainText('2 ordini ancora aperti con questo numero', { timeout: 5000 })
  await shareIt(page).click()
  await expect(question(page)).toContainText('Cliente 8 nuovo')
  await expect(question(page)).not.toContainText('Mario')
  await shareIt(page).click()
  await finish(page, '8')

  // The proposed number is no different.
  await expect(slip(page)).toContainText('9')
  await fill(page, 'Bruno')
  await confirmButton(page).click()
  await expect(question(page)).toContainText('Zoë pronto')
  await question(page).getByRole('button', { name: 'Correggi il numero' }).click()
  await expect(question(page)).toBeHidden()
  await type(page, '12')
  await useIt(page).click()
  await confirmButton(page).click()
  await finish(page, '12')
})

test('an answer is only for one order: the next one with the same number asks again', async ({ page }) => {
  await openStand(page, [{ number: 8, customer: 'Mario' }])
  for (const customer of ['Anna', 'Bruno']) {
    await correct(page, '8')
    await fill(page, customer)
    await confirmButton(page).click()
    await expect(question(page)).toContainText('Mario nuovo')
    await shareIt(page).click()
    await finish(page, '8')
  }
})

test('when more than one open order has the number, the question says how many', async ({ page }) => {
  await openStand(page, [{ number: 8, customer: 'Mario' }, { number: 8, customer: 'Zoë' }])
  await correct(page, '8')
  await fill(page, 'Anna')
  await confirmButton(page).click()
  const both = page.getByRole('dialog', { name: 'Il n. 8 è già di altri 2 ordini' })
  await expect(both).toContainText('più clienti avranno lo stesso numero')
  await expect(both.getByRole('listitem')).toHaveCount(2)
  await both.getByRole('button', { name: 'Usa lo stesso' }).click()
  await finish(page, '8')
})

for (const [device, viewport] of Object.entries({ iPad: { width: 1080, height: 810 }, iPhone: { width: 390, height: 844 } })) {
  test(`on ${device} if the other order is delivered while asking, the question stays true, still and answered`, async ({ page }) => {
    await page.setViewportSize(viewport)
    const long = 'Massimiliano Bartolomeo della Rovere Con'
    const kitchen = await openStand(page, [{ number: 8, customer: long, status: 'preparing' }])
    await correct(page, '8')
    await fill(page, 'Anna')
    await confirmButton(page).click()
    // Once the window has stopped opening.
    await shareIt(page).click({ trial: true })
    const place = await shareIt(page).boundingBox()
    kitchen.status(1, 'delivered')
    await expect(question(page)).toContainText(`${long} consegnato`, { timeout: 5000 })
    await expect(question(page)).not.toContainText(/apert|aspettano/)
    expect(await shareIt(page).boundingBox()).toEqual(place)
    await shareIt(page).click()
    await finish(page, '8')
  })
}

test('what happens to the other order while the cart is open counts, and an answer is not asked again', async ({ page }) => {
  const kitchen = await openStand(page, [{ number: 1, customer: 'Mario' }])
  await correct(page, '1')
  await fill(page, 'Anna')
  await confirmButton(page).click()
  kitchen.status(1, 'ready')
  await expect(question(page)).toContainText('Mario pronto', { timeout: 5000 })
  // Accepted, but something else is still missing: asked no more.
  await nameField(page).evaluate((field: HTMLInputElement) => {
    field.value = ''
    field.dispatchEvent(new Event('input'))
  })
  await shareIt(page).click()
  await expect(cart(page)).toContainText('Scrivi il nome del cliente.')
  await nameField(page).fill('Anna')
  await confirmButton(page).click()
  await finish(page, '1')

  // Delivered in the meantime: nothing to ask.
  await correct(page, '1')
  await fill(page, 'Bruno')
  await expect(cart(page)).toContainText('2 ordini ancora aperti')
  await correct(page, '3')
  kitchen.create(3)
  await expect(cart(page)).toContainText('È diCliente 3(nuovo)', { timeout: 5000 })
  kitchen.status(3, 'delivered')
  await expect(cart(page)).toContainText('Era diCliente 3(consegnato)', { timeout: 5000 })
  await confirmButton(page).click()
  await finish(page, '3')
})

for (const [device, viewport] of Object.entries({ iPad: { width: 1080, height: 810 }, iPhone: { width: 390, height: 844 } })) {
  test(`on ${device} the longest names and numbers fit, and a correction moves nothing`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await openStand(page, [{ number: 57, customer: 'Massimiliano Bartolomeo della Rovere Con' }])
    await expect(slip(page)).toContainText('58')
    const below = async () => (await nameField(page).boundingBox())!.y - (await cart(page).boundingBox())!.y
    const before = await below()
    await slip(page).click()
    await type(page, '57')
    await expect(pad(page)).toContainText('Massimiliano')
    expect(await pad(page).evaluate((box) => box.scrollWidth - box.clientWidth)).toBeLessThanOrEqual(0)
    await useIt(page).click()
    await correct(page, '999999')
    expect(await below()).toBe(before)
    const spill = await slip(page).evaluate((button) => {
      const { left, right } = button.getBoundingClientRect()
      return [...button.querySelectorAll('span')].some((item) => item.getBoundingClientRect().left < left + 4 || item.getBoundingClientRect().right > right - 4)
    })
    expect(spill).toBe(false)
  })
}

for (const [device, viewport] of Object.entries({ iPad: { width: 1080, height: 810 }, iPhone: { width: 390, height: 844 } })) {
  test(`on ${device} a number of a delivered order is only a note: nothing moves and nothing is asked`, async ({ page }) => {
    await page.setViewportSize(viewport)
    const long = 'Massimiliano Bartolomeo della Rovere Con'
    const kitchen = await openStand(page, [{ number: 57, customer: long }])
    await correct(page, '57')
    await fill(page, 'Anna')
    await expect(cart(page)).toContainText(`È di${long}(nuovo)`)
    const before = await places(page)
    kitchen.status(1, 'delivered')
    await expect(cart(page)).toContainText(`Era di${long}(consegnato)`, { timeout: 5000 })
    expect(await places(page)).toEqual(before)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(viewport.width)
    await confirmButton(page).click()
    await finish(page, '57')
  })
}

test('with a product that has run out too, one question follows the other, and the number stays the one that was on the screen', async ({ page }) => {
  const kitchen = await openStand(page, [{ number: 20, customer: 'Mario' }])
  await expect(slip(page)).toContainText('21')
  await fill(page, 'Anna')
  kitchen.mark(1, 'sold_out')
  await expect(cart(page)).toContainText('ne manca 1', { timeout: 5000 })
  await confirmButton(page).click()
  const force = page.getByRole('dialog', { name: 'Scorta finita: vendere lo stesso?' })
  await expect(force).toBeVisible()
  // This device has not confirmed anything yet: with this one it would propose 22, and then 51.
  kitchen.create(21)
  kitchen.create(50)
  await expect(cart(page)).toContainText('È diCliente 21', { timeout: 5000 })
  await force.getByRole('button', { name: 'Vendi lo stesso' }).click()
  await expect(question(page)).toContainText('Cliente 21 nuovo')
  await expect(force).toBeHidden()
  await shareIt(page).click()
  await finish(page, '21')
  await expect(slip(page)).toContainText('22')
})

test('a finger that keeps tapping neither answers nor closes, and never presses what was behind', async ({ page }) => {
  await openStand(page, [{ number: 5, customer: 'Mario' }])
  await slip(page).dblclick()
  await expect(pad(page)).toBeVisible()
  await expect(pad(page).getByRole('button', { name: 'Annulla' })).toBeVisible()
  await tapThere(pad(page).getByRole('button', { name: 'Annulla' }), 2)
  await expect(pad(page)).toBeVisible()
  await type(page, '5')
  await useIt(page).dblclick()
  await fill(page, 'Anna')

  await confirmButton(page).dblclick()
  await expect(question(page)).toBeVisible()
  await tapThere(shareIt(page), 3)
  await expect(question(page)).toBeVisible()
  await expect(confirmation(page)).toHaveCount(0)
  await shareIt(page).dblclick()
  await finish(page, '5')
  await expect(cart(page)).toContainText('Tocca i prodotti per aggiungerli.')
})

test('if the device is slow, the cashier can tell afterwards whether a corrected order was saved', async ({ page }) => {
  await openStand(page, [{ number: 57 }])
  const warning = page.getByRole('alert')
  await correct(page, '7')
  await fill(page, 'Anna')
  await keepDatabaseBusy(page)
  await confirmButton(page).click()
  await expect(warning).toContainText("Se propone ancora il foglietto n. 58, rifai l'ordine", { timeout: 6000 })
  await expect(slip(page)).toBeDisabled()
  await freeDatabase(page)
  await finish(page, '7')

  // From 8 back to 7: saved or not, the next one would be 8.
  await correct(page, '7')
  await fill(page, 'Bruno')
  await confirmButton(page).click()
  await expect(shareIt(page)).toBeEnabled()
  await page.evaluate(() => (document.title = ''))
  await keepDatabaseBusy(page)
  await shareIt(page).click()
  await expect(warning).toContainText('Poi scrivi 7 come numero: se risulta di Bruno', { timeout: 6000 })
  await freeDatabase(page)
  await finish(page, '7')
})

test('a price that changes behind the question is read before confirming, and the answer is kept', async ({ page }) => {
  const kitchen = await openStand(page, [{ number: 5, customer: 'Mario' }])
  await correct(page, '5')
  await fill(page, 'Anna')
  await confirmButton(page).click()
  await expect(question(page)).toBeVisible()
  kitchen.reprice(1, 700)
  await expect(cart(page)).toContainText('7,00 €', { timeout: 5000 })
  await shareIt(page).click()
  await expect(question(page)).toBeHidden()
  await expect(confirmation(page)).toHaveCount(0)
  await expect(notice(page)).toContainText('ora 7,00 €')
  await page.getByRole('button', { name: 'Ho visto' }).click()
  await confirmButton(page).click()
  await finish(page, '5')
})

test('what the operator says while the keypad is open is news only once it is closed', async ({ page }) => {
  const kitchen = await openStand(page, [{ number: 5 }], [{ name: PRODUCT, quantity: 6 }])
  await expect(tile(page, PRODUCT)).toContainText('5 pz')
  await slip(page).click()
  kitchen.load(1, 30)
  // Behind the keypad it has no role.
  await expect(page.locator('ul button.text-left')).toContainText('35 pz', { timeout: 5000 })
  await page.waitForTimeout(300)
  await expect(page.locator('[data-news]')).toHaveText('')
  await pad(page).getByRole('button', { name: 'Annulla' }).click()
  await expect(page.locator('[data-news]')).toContainText('30 pezzi pronti')
})
