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
const confirmation = (page: Page) => page.getByRole('region', { name: 'Ordine confermato' })
/** Known only once confirmed: before, the orders of the other tests arriving on this new device may move it on. */
const confirmedNumber = async (page: Page) => /n\. (\d+)/.exec((await confirmation(page).textContent())!)![1]!
const nameField = (page: Page) => page.getByLabel('Nome del cliente')

async function order(page: Page, product: string, customer: string) {
  await tile(page, product).click()
  await nameField(page).fill(customer)
  await confirmButton(page).click()
  await expect(confirmation(page)).toContainText(customer)
  const number = await confirmedNumber(page)
  await page.getByRole('button', { name: 'Nuovo ordine' }).click()
  return number
}

/** What the orders of this customer say in the database of this device. */
const stored = (page: Page, customer: string) =>
  page.evaluate(
    (customer) =>
      new Promise<{ data: { note?: string; lines: object[] } }[]>((resolve) => {
        const opening = indexedDB.open('comanda')
        opening.onsuccess = () => {
          const reading = opening.result.transaction('orders').objectStore('orders').getAll()
          reading.onsuccess = () => {
            opening.result.close()
            const orders = reading.result.flatMap(({ create }) => (create?.data.customer === customer ? create : []))
            resolve(orders.sort((a, b) => a.at - b.at))
          }
        }
      }),
    customer,
  )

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
  await nameField(page).fill(customer)
  // As soon as the next screen is there, a second tap that lands on its button must not press it.
  const pressable = page.evaluate(
    () =>
      new Promise<boolean>((resolve) => {
        new MutationObserver((_, observer) => {
          const next = [...document.querySelectorAll('button')].find((item) => item.textContent === 'Nuovo ordine')
          if (!next) return
          observer.disconnect()
          const { x, y, width, height } = next.getBoundingClientRect()
          resolve(next.contains(document.elementFromPoint(x + width / 2, y + height / 2)))
        }).observe(document.body, { subtree: true, childList: true })
      }),
  )
  // A nervous finger.
  await confirmButton(page).dblclick()
  expect(await pressable).toBe(false)

  await expect(confirmation(page)).toContainText(customer)
  const number = await confirmedNumber(page)
  await expect(confirmation(page)).toContainText('11,00 €')

  const card = cards(operator, customer)
  await expect(card).toBeVisible({ timeout: 5000 })
  await expect(card.getByRole('heading')).toContainText(number)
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

test('a price changed by the admin counts for the new orders, and never for the confirmed ones', async ({ page, browser }) => {
  const product = unique('Birra')
  const customer = unique('Prezzo')
  const change = await (await openAdmin(browser)).addProduct(product, 450)
  const operator = await openOperator(browser)
  await login(page, 'cashier')
  await order(page, product, customer)
  await tile(page, product).click()
  await nameField(page).fill(customer)

  // The tap already on its way: it lands in the very moment the amount on the screen changes.
  await page.evaluate(() => {
    const button = [...document.querySelectorAll('button')].find((item) => item.textContent!.trim() === 'Conferma ordine')!
    const watched = document.querySelector('[aria-labelledby=cart-title]')!
    new MutationObserver((_, observer) => {
      if (!watched.textContent!.includes('5,00 €')) return
      observer.disconnect()
      button.click()
      document.title = 'toccato'
    }).observe(watched, { subtree: true, childList: true, characterData: true })
  })
  await change({ price_cents: 500 })
  const notice = cart(page).getByRole('alert')
  await expect(notice).toContainText(`${product}: ora 5,00 €, prima 4,50 €.`)
  await expect(page).toHaveTitle('toccato')
  await expect(tile(page, product)).toContainText('5,00 €')
  await expect(cart(page)).toContainText('Totale5,00 €')
  await expect(confirmation(page)).toHaveCount(0)
  await expect(confirmButton(page)).toBeDisabled()

  await page.getByRole('button', { name: 'Ho visto' }).click()
  await expect(notice).toHaveCount(0)
  await confirmButton(page).click()
  await expect(confirmation(page)).toContainText('5,00 €')

  await expect(cards(operator, customer)).toHaveCount(2)
  const line = { name: product, quantity: 1 }
  expect((await stored(operator, customer)).map(({ data }) => data.lines)).toMatchObject([
    [{ ...line, price_cents: 450 }],
    [{ ...line, price_cents: 500 }],
  ])
})

test('a product renamed or no longer on sale changes the open cart only with a notice', async ({ page, browser }) => {
  const [kept, gone, renamed] = [unique('Toast'), unique('Tigella'), unique('Toast farcito')]
  const admin = await openAdmin(browser)
  const rename = await admin.addProduct(kept, 300)
  const remove = await admin.addProduct(gone, 200)
  await login(page, 'cashier')
  await tile(page, kept).click()
  await tile(page, gone).click()
  await nameField(page).fill('Mario')

  await rename({ name: renamed })
  await remove({ active: false })
  const notice = cart(page).getByRole('alert')
  await expect(notice).toContainText(`${kept} ora si chiama ${renamed}.`)
  await expect(notice).toContainText(`${gone}: tolto, non è più in vendita.`)
  await expect(cart(page)).toContainText('Totale3,00 €')
  await expect(cart(page).getByRole('list', { name: 'Carrello' })).toContainText('3,00 €')
  await expect(confirmButton(page)).toBeDisabled()
})

test('a note reaches the operator, well in sight', async ({ page, browser }) => {
  const product = unique('Insalata')
  const customer = unique('Nota')
  const note = `Allergia alle noci. ${'x'.repeat(130)}`
  await (await openAdmin(browser)).addProduct(product, 700)
  const operator = await openOperator(browser)
  await login(page, 'cashier')
  await tile(page, product).click()
  await nameField(page).fill(customer)
  // As typed: `fill` ignores the limit of the field.
  await page.getByLabel('Nota').pressSequentially(note)
  await expect(cart(page)).toContainText('La nota è arrivata al limite di 140 caratteri.')
  await confirmButton(page).click()
  await expect(confirmation(page)).toContainText(note.slice(0, 140))
  await page.getByRole('button', { name: 'Nuovo ordine' }).click()
  await expect(page.getByLabel('Nota')).toHaveValue('')

  await expect(cards(operator, customer)).toContainText(`Nota: ${note.slice(0, 140)}`)
})

test('the change stays on the screen until the next order, and nowhere else', async ({ page, browser }) => {
  const product = unique('Piatto')
  const customer = unique('Contanti')
  await (await openAdmin(browser)).addProduct(product, 1150)
  await login(page, 'cashier')
  const bodies: string[] = []
  page.on('request', (request) => bodies.push(request.postData() ?? ''))
  const change = cart(page).getByRole('group', { name: 'Resto' })
  await tile(page, product).click()
  await change.getByRole('button', { name: '10 €', exact: true }).click()
  await expect(change).toContainText('Mancano 1,50 €')
  await change.getByRole('button', { name: 'Esatto' }).click()
  await expect(change).toContainText('Resto 0,00 €')
  await change.getByRole('button', { name: 'Altro importo' }).click()
  await page.getByLabel('Importo ricevuto in euro').fill('77,77')
  await page.keyboard.press('Enter')
  await expect(change).toContainText('Resto 66,27 €')
  await change.getByRole('button', { name: '5 €', exact: true }).click()

  // What is missing never stops the cashier.
  await nameField(page).fill(customer)
  await confirmButton(page).click()
  const confirmed = confirmation(page).getByRole('group', { name: 'Resto' })
  await expect(confirmed).toContainText('Mancano 6,50 €')
  const place = await confirmed.getByRole('button', { name: '20 €' }).boundingBox()
  await confirmed.getByRole('button', { name: '20 €' }).click()
  expect(await confirmed.getByRole('button', { name: '20 €' }).boundingBox()).toEqual(place)
  await expect(confirmed).toContainText('Resto 8,50 €')
  await expect(page.getByText('Operazioni in coda: 0')).toBeVisible()
  await expect(confirmed).toContainText('Resto 8,50 €')

  expect(Object.keys((await stored(page, customer))[0]!.data)).toEqual(['evening_id', 'number', 'customer', 'lines'])
  expect(bodies.filter((body) => body.includes(customer)).join()).not.toMatch(/received|change|resto/i)
  await page.getByRole('button', { name: 'Nuovo ordine' }).click()
  await expect(change).toContainText('Quanti euro ha dato il cliente?')
  await expect(cart(page)).toContainText('Totale0,00 €')
})

test('an open order with the same name is only a notice', async ({ page, browser }) => {
  const product = unique('Calzone')
  const customer = unique('Zoë')
  await (await openAdmin(browser)).addProduct(product, 500)
  await login(page, 'cashier')
  const number = await order(page, product, customer)

  const notice = cart(page).getByRole('status')
  await expect(notice).toHaveCount(0)
  await tile(page, product).click()
  await nameField(page).fill(customer.replace('ë', 'e').toUpperCase())
  await expect(notice).toContainText(`C'è già un ordine aperto con questo nome: n. ${number}.`)
  await confirmButton(page).click()
  await expect(confirmation(page)).toBeVisible()
})

test('the cart is changed line by line, and emptied only after asking', async ({ page, browser }) => {
  const [first, second] = [unique('Arrosticino'), unique('Bruschetta')]
  const admin = await openAdmin(browser)
  await admin.addProduct(first, 100)
  await admin.addProduct(second, 200)
  await login(page, 'cashier')
  await tile(page, first).click()
  await tile(page, second).click()
  await page.getByRole('button', { name: `Aggiungi un ${first}` }).click()
  await expect(cart(page)).toContainText('Totale4,00 €')

  // Tapping too many times never reaches the line below.
  const less = page.getByRole('button', { name: `Togli un ${first}` })
  const place = await less.boundingBox()
  await less.click()
  await less.click()
  expect(await less.boundingBox()).toEqual(place)
  await expect(less).toBeDisabled()
  await expect(cart(page)).toContainText('Totale2,00 €')

  await nameField(page).fill('Mario')
  await cart(page).getByRole('button', { name: 'Svuota carrello' }).click()
  await page.getByRole('button', { name: "Continua l'ordine" }).click()
  await expect(cart(page)).toContainText('Totale2,00 €')
  await cart(page).getByRole('button', { name: 'Svuota carrello' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Svuota carrello' }).click()
  await expect(cart(page)).toContainText('Totale0,00 €')
  await expect(nameField(page)).toHaveValue('')
  await expect(confirmButton(page)).toBeDisabled()
})

for (const [device, width, height, left] of [
  ['iPad', 1080, 810, 400],
  ['iPhone', 390, 844, 430],
] as const) {
  test(`with the keyboard open on an ${device}, name, total and confirmation stay in sight`, async ({ page, browser }) => {
    const product = unique('Spiedino')
    await (await openAdmin(browser)).addProduct(product, 250)
    // As on iOS: the keyboard covers the page and only the visual viewport gets smaller, moved to show the field.
    await page.addInitScript(() => {
      const viewport = Object.assign(new EventTarget(), { height: innerHeight, offsetTop: 0, scale: 1 })
      Object.defineProperty(window, 'visualViewport', { value: viewport })
    })
    await page.setViewportSize({ width, height })
    await login(page, 'cashier')
    await tile(page, product).click()
    const before = await cart(page).boundingBox()
    const top = height - left - 60
    const setKeyboard = (height: number, offsetTop: number) =>
      page.evaluate((change) => Object.assign(window.visualViewport!, change).dispatchEvent(new Event('resize')), { height, offsetTop })
    await setKeyboard(left, top)

    for (const item of [nameField(page), page.getByLabel('Nota'), cart(page).getByText('Totale'), confirmButton(page)]) {
      await expect(async () => {
        const box = (await item.boundingBox())!
        expect(box.y).toBeGreaterThanOrEqual(top)
        expect(box.y + box.height).toBeLessThanOrEqual(top + left)
      }).toPass({ timeout: 2000 })
    }
    await setKeyboard(height, 0)
    expect(await cart(page).boundingBox()).toEqual(before)
  })
}

test('on an iPhone the cart is below the products, one tap away', async ({ page, browser }) => {
  const product = unique('Gelato')
  const customer = unique('Telefono')
  const more = [unique('Sorbetto'), unique('Granita'), unique('Macedonia')]
  const admin = await openAdmin(browser)
  for (const name of [product, ...more]) await admin.addProduct(name, 250)
  await page.setViewportSize({ width: 390, height: 844 })
  await login(page, 'cashier')
  await tile(page, product).click()
  const products = (await tile(page, product).boundingBox())!
  expect((await cart(page).boundingBox())!.y).toBeGreaterThan(products.y + products.height)

  for (const name of more) await tile(page, name).click()
  const bar = page.getByRole('button', { name: /^Carrello \(4\)/ })
  await bar.click()
  await expect(confirmButton(page)).toBeInViewport({ ratio: 1 })
  await expect(bar).toBeHidden()
  const list = cart(page).getByRole('list', { name: 'Carrello' }).locator('..')
  expect(await list.evaluate((box) => box.scrollHeight - box.clientHeight)).toBeLessThanOrEqual(1)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
  await nameField(page).fill(customer)
  await confirmButton(page).click()
  await expect(confirmation(page)).toContainText(customer)
})

test('when the device is slow to save, the cashier knows what to do and cannot create a second order', async ({ page, browser }) => {
  const product = unique('Toast')
  const customer = unique('Lento')
  await (await openAdmin(browser)).addProduct(product, 350)
  const operator = await openOperator(browser)
  await login(page, 'cashier')
  await tile(page, product).click()
  await nameField(page).fill(customer)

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
  const [, number] = /foglietto n\. (\d+),/.exec((await warning.textContent())!)!
  await expect(confirmButton(page)).toBeDisabled()
  await expect(nameField(page)).toBeDisabled()
  // The warning does not push the button out of the cart.
  const bottom = async (item: Locator) => (await item.boundingBox())!.y + (await item.boundingBox())!.height
  expect(await bottom(confirmButton(page))).toBeLessThan(await bottom(page.locator('[data-slot=card]')))
  await tile(page, product).click()
  await expect(cart(page)).toContainText('Totale3,50 €')

  await page.evaluate(() => (document.title = 'libero'))
  await expect(confirmation(page)).toContainText(customer)
  expect(await confirmedNumber(page)).toBe(number)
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
