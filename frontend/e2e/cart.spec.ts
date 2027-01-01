import { expect, test, type Locator, type Page } from '@playwright/test'
import {
  cart,
  confirmation,
  confirmButton,
  confirmedNumber,
  expectTotal,
  nameField,
  notice,
  simulateKeyboard,
  tile,
} from './cashier'
import { openKitchen } from './kitchen'

const SCREENS = {
  'iPad 10.2': { width: 1080, height: 810, keyboard: 400 },
  'iPad 11': { width: 1180, height: 820, keyboard: 410 },
  iPhone: { width: 390, height: 844, keyboard: 430 },
}
type Screen = (typeof SCREENS)[keyof typeof SCREENS]

/** A cashier with these many different products in the cart, and how the admin changes them. */
async function fillCart(page: Page, screen: Screen, count: number) {
  const products = Array.from({ length: count }, (_, index) => `Voce${index + 1}`)
  await page.setViewportSize(screen)
  // More than those in the cart: the grid scrolls, as with a real price list.
  const others = Array.from({ length: 24 }, (_, index) => `Altro ${index + 1}`)
  const kitchen = await openKitchen(page, [], { stock: [...products, ...others].map((name) => ({ name })), role: 'cashier' })
  const changes = products.map((_, index) => ({ price_cents }: { price_cents: number }) => kitchen.reprice(index + 1, price_cents))
  for (const product of products) await tile(page, product).click()
  return { products, changes }
}

const boxes = (items: Locator) => items.evaluateAll((all) => all.map((item) => item.getBoundingClientRect().toJSON() as DOMRect))
const overlap = (a: DOMRect, b: DOMRect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
/** Nothing covers it, not even in part. */
const whole = (item: Locator) =>
  item.evaluate((element) => {
    const { left, right, top, bottom } = element.getBoundingClientRect()
    const corners = [[left + 6, top + 6], [right - 6, top + 6], [left + 6, bottom - 6], [right - 6, bottom - 6]] as const
    return corners.every(([x, y]) => element.contains(document.elementFromPoint(x, y)))
  })

test('a change that arrives just before the tap on «Ho visto» is not taken as seen', async ({ page }) => {
  const { products, changes } = await fillCart(page, SCREENS['iPad 10.2'], 2)
  await nameField(page).fill('Mario')
  changes[0]!({ price_cents: 600 })
  await expect(notice(page)).toContainText(`${products[0]}: ora 6,00 €`)
  await expect(page.getByRole('button', { name: 'Ho visto' })).toBeEnabled()

  // The finger comes down in the very moment the second one appears.
  await page.evaluate((second) => {
    new MutationObserver((_, observer) => {
      const alert = [...document.querySelectorAll('[role=alert]')].find((item) => item.textContent!.includes(second))
      if (!alert) return
      observer.disconnect()
      ;[...alert.querySelectorAll('button')].at(-1)!.click()
      document.title = 'toccato'
    }).observe(document.body, { subtree: true, childList: true, characterData: true })
  }, `${products[1]}: ora`)
  changes[1]!({ price_cents: 700 })
  await expect(page).toHaveTitle('toccato')
  await expect(notice(page)).toContainText('2 modifiche al listino')
  await expect(notice(page)).toContainText(`${products[1]}: ora 7,00 €`)
  await expect(confirmButton(page)).toHaveCount(0)

  await page.getByRole('button', { name: 'Ho visto' }).click()
  await expect(notice(page)).toHaveCount(0)
  await confirmButton(page).click()
  await expect(confirmation(page)).toContainText('13,00 €')
})

for (const [device, screen] of Object.entries(SCREENS)) {
  test(`${device}: «Ho visto» is always whole and never where + or − were, and every change can be read`, async ({ page }) => {
    const { products, changes } = await fillCart(page, screen, 8)
    if (device === 'iPhone') await page.getByRole('button', { name: /^Carrello \(8\)/ }).click()
    const steppers = page.getByRole('button', { name: /^(Togli|Aggiungi) un Voce/ })
    const before = await boxes(steppers)

    for (const change of changes) change({ price_cents: 600 })
    await expect(notice(page)).toContainText('8 modifiche al listino')
    const button = page.getByRole('button', { name: 'Ho visto' })
    await expect(button).toBeEnabled()
    expect(await whole(button)).toBe(true)
    const [place] = await boxes(button)
    for (const stepper of [...before, ...(await boxes(steppers))]) expect(overlap(place!, stepper)).toBe(false)

    // They do not all fit: it says so, and they can all be reached.
    const list = notice(page).getByRole('list')
    await expect(notice(page)).toContainText(/\d altr[ae] sotto/)
    await list.evaluate((box) => box.scrollTo(0, box.scrollHeight))
    await expect(notice(page)).not.toContainText(/\d altr[ae] sotto/)
    await expect(notice(page)).toContainText(/\d altr[ae] sopra/)
    await expect(list.getByText(products[7]!)).toBeInViewport({ ratio: 1 })
    expect(await whole(button)).toBe(true)
  })
}

for (const device of ['iPad 10.2', 'iPad 11'] as const) {
  test(`${device}: a long cart says how many lines are out of sight, and shows at least five`, async ({ page }) => {
    await fillCart(page, SCREENS[device], 8)
    await expectTotal(page, '44,00', 8)
    const list = cart(page).getByRole('list', { name: 'Carrello' })
    const inSight = () =>
      list.evaluate((items) => {
        const box = items.parentElement!.getBoundingClientRect()
        return [...items.children].filter((item) => {
          const { top, bottom } = item.getBoundingClientRect()
          return top >= box.top - 2 && bottom <= box.bottom + 2
        }).length
      })
    // At the end, where the last product was added.
    const seen = await inSight()
    expect(seen).toBeGreaterThanOrEqual(5)
    await expect(cart(page)).toContainText(`${8 - seen} altre sopra`)
    await list.evaluate((items) => items.parentElement!.scrollTo(0, 0))
    await expect(cart(page)).toContainText(`${8 - (await inSight())} altre sotto`)
    await expect(cart(page)).not.toContainText('sopra')
    await expect(confirmButton(page)).toBeInViewport({ ratio: 1 })
  })
}

test('an amount that makes no sense never reaches the next customer', async ({ page }) => {
  const { products } = await fillCart(page, SCREENS['iPad 10.2'], 1)
  const amount = page.getByLabel('Importo ricevuto in euro')
  const problem = page.getByText('Scrivi al massimo due cifre dopo la virgola')
  const typeNonsense = async () => {
    await page.getByRole('button', { name: 'Altro importo' }).click()
    await amount.fill('50.000')
    await page.keyboard.press('Enter')
    await expect(problem).toBeVisible()
  }
  const expectClean = async () => {
    await expect(page.getByText('Quanti euro ha dato il cliente?')).toBeVisible()
    await expect(amount).toHaveCount(0)
    await expect(problem).toHaveCount(0)
  }

  await typeNonsense()
  await cart(page).getByRole('button', { name: 'Svuota carrello' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Svuota carrello' }).click()
  await expectClean()

  await tile(page, products[0]!).click()
  await nameField(page).fill('Mario')
  await typeNonsense()
  await confirmButton(page).click()
  await expect(confirmation(page)).toBeVisible()
  await typeNonsense()
  await page.getByRole('button', { name: 'Nuovo ordine' }).click()
  await expect(cart(page)).toBeVisible()
  await expectClean()
})

for (const [device, screen] of Object.entries(SCREENS)) {
  for (const withKeyboard of [false, true]) {
    test(`${device}${withKeyboard ? ' with the keyboard open' : ''}: the first tap on «Conferma» counts, whatever was being typed`, async ({ page }) => {
      if (withKeyboard) await simulateKeyboard(page)
      const { products } = await fillCart(page, screen, 1)
      if (withKeyboard) {
        // It opens with a field, and closes as soon as the field is left: also halfway through a tap.
        await page.evaluate((open) => {
          const set = (height: number, offsetTop: number) =>
            Object.assign(window.visualViewport!, { height, offsetTop }).dispatchEvent(new Event('resize'))
          const isField = (event: Event) => (event.target as HTMLElement).matches('input')
          addEventListener('focusin', (event) => isField(event) && set(open, innerHeight - open - 60))
          addEventListener('focusout', (event) => isField(event) && set(innerHeight, 0))
        }, screen.keyboard)
      }

      for (const last of ['Nome del cliente', 'Nota', 'Importo ricevuto in euro', 'nonsense']) {
        await nameField(page).fill('Mario')
        if (last === 'Nota') await page.getByLabel('Nota').fill('Senza sale')
        if (last.startsWith('Importo') || last === 'nonsense') {
          // «Fine» on the keyboard: with it open there is room only for name and note.
          await page.keyboard.press('Enter')
          await page.getByRole('button', { name: 'Altro importo' }).click()
          await page.getByLabel('Importo ricevuto in euro').fill(last === 'nonsense' ? '50.000' : '37,50')
        }
        await expect(page.locator('input:focus')).toBeVisible()
        if (withKeyboard) await expect(cart(page).locator('[data-slot=card]')).toHaveCSS('position', 'fixed')
        await confirmButton(page).scrollIntoViewIfNeeded()
        const [place] = await boxes(confirmButton(page))
        const x = place!.x + place!.width / 2
        // Near the edge, where the smallest movement is enough to miss.
        const y = place!.y + 4
        await page.mouse.move(x, y)
        await page.mouse.down()
        await page.waitForTimeout(120)
        expect((await boxes(confirmButton(page)))[0]).toEqual(place)
        await page.mouse.up()
        await expect(confirmation(page)).toBeVisible()
        if (last.startsWith('Importo')) await expect(confirmation(page)).toContainText('Resto 32,00 €')
        await page.getByRole('button', { name: 'Nuovo ordine' }).click()
        await tile(page, products[0]!).click()
      }
    })
  }
}

/** As a device that has only received the orders: the number follows the highest it knows. */
const forgetNumbering = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((done) => {
        const opening = indexedDB.open('comanda')
        opening.onsuccess = () => {
          const transaction = opening.result.transaction('meta', 'readwrite')
          transaction.objectStore('meta').delete('numbering')
          transaction.oncomplete = () => done(opening.result.close())
        }
      }),
  )

test('while saving, the number stays the one confirmed even if the next one changes', async ({ page }) => {
  await fillCart(page, SCREENS['iPad 10.2'], 1)
  await forgetNumbering(page)
  await nameField(page).fill('Lento')
  await expect(page.getByText('Operazioni in coda: 0')).toBeVisible()

  // No news from the server, which would wait in the same line.
  await page.route('**/api/sync', (route) => route.abort())
  await expect(page.getByRole('region', { name: 'Sincronizzazione' }).getByRole('paragraph').first()).toHaveText('Offline')

  // The order waits for the queue, which is busy. Just before it, though, the orders are read again with a new one among them.
  await page.evaluate(
    () =>
      new Promise<void>((ready) => {
        const opening = indexedDB.open('comanda')
        opening.onsuccess = () => {
          const db = opening.result
          let confirmed = false
          const hold = (store: IDBObjectStore, over: () => boolean) => {
            if (!over()) store.count().onsuccess = () => hold(store, over)
          }
          const saving = db.transaction(['orders', 'evenings'], 'readwrite')
          const orders = saving.objectStore('orders')
          saving.objectStore('evenings').getAll().onsuccess = (event) => {
            const [{ id: evening }] = (event.target as IDBRequest).result
            const id = crypto.randomUUID()
            const data = { evening_id: evening, number: 990_000, customer: 'Altra cassa', lines: [] }
            orders.put({ id, evening, create: { id, type: 'order.create', author: 'cashier', device: id, at: 1, data } })
            hold(orders, () => confirmed)
            hold(db.transaction('queue', 'readwrite').objectStore('queue'), () => document.title === 'libero')
            // Dexie reads again whatever is on the screen: these reads come before the order in line.
            dispatchEvent(new CustomEvent('x-storagemutated-1', { detail: { all: { d: 1, from: -Infinity, to: [[]] } } }))
            addEventListener('click', () => setTimeout(() => (confirmed = true), 300), { once: true })
            setTimeout(ready, 300)
          }
        }
      }),
  )
  const number = await cart(page).getByRole('heading').locator('span').last().textContent()
  expect(number).not.toBe('990001')
  await confirmButton(page).click()
  await expect(page.getByRole('alert')).toContainText(`foglietto n. ${number},`, { timeout: 6000 })
  await expect(cart(page).getByRole('heading')).toContainText(number!)

  await page.evaluate(() => (document.title = 'libero'))
  await expect(confirmation(page)).toBeVisible()
  expect(await confirmedNumber(page)).toBe(number)
})

for (const [device, screen] of Object.entries(SCREENS)) {
  test(`${device}: repeated taps where «Ho visto» comes up do not dismiss what nobody has read`, async ({ page }) => {
    const { changes } = await fillCart(page, screen, 1)
    // Every 250 ms, on whatever is there. Inside the page, or a slow machine would leave enough time to read.
    await page.evaluate(() => {
      const tap = (left: number) => {
        const button = [...document.querySelectorAll('[role=alert] button')].find((item) => item.textContent!.includes('Ho visto'))
        if (!button) return void (document.title = 'chiuso')
        const { x, y, width, height } = button.getBoundingClientRect()
        const target = document.elementFromPoint(x + width / 2, y + height / 2)!
        for (const type of ['pointerdown', 'pointerup']) target.dispatchEvent(new PointerEvent(type, { bubbles: true }))
        target.dispatchEvent(new MouseEvent('click', { bubbles: true }))
        if (left > 0) setTimeout(tap, 250, left - 1)
        else document.title = 'finito'
      }
      new MutationObserver((_, observer) => {
        if (!document.querySelector('[role=alert]')) return
        observer.disconnect()
        setTimeout(tap, 250, 8)
      }).observe(document.body, { subtree: true, childList: true })
    })
    changes[0]!({ price_cents: 600 })
    // The change takes up to 5 seconds to arrive, and the taps two more.
    await expect(page).toHaveTitle(/chiuso|finito/, { timeout: 10_000 })
    await expect(page).toHaveTitle('finito')
    await expect(notice(page)).toBeVisible()

    // Once read, one tap is enough.
    await page.getByRole('button', { name: 'Ho visto' }).click()
    await expect(notice(page)).toHaveCount(0)
  })
}

for (const [screen, width, height, text] of [
  ['iPad 10.2', 1080, 810, '100%'],
  ['a low screen', 1024, 600, '100%'],
  ['larger text', 1080, 810, '150%'],
] as const) {
  test(`${screen}: the page never scrolls away, and «Conferma» stays inside the cart`, async ({ page }) => {
    const { products } = await fillCart(page, { width, height, keyboard: 0 }, 9)
    await page.addStyleTag({ content: `html { font-size: ${text} }` })
    // In the cart, but far below what is in sight.
    await tile(page, products[0]!).scrollIntoViewIfNeeded()
    const excess = () => page.evaluate(() => document.documentElement.scrollHeight - innerHeight)
    await expect.poll(excess).toBeLessThanOrEqual(0)
    // With larger text the button grows little by little, and the two boxes are not measured in the same moment.
    await page.evaluate(() => Promise.all(document.getAnimations().map(({ finished }) => finished)))

    const [card] = await boxes(cart(page).locator('[data-slot=card]'))
    const [button] = await boxes(confirmButton(page))
    expect(button!.bottom).toBeLessThanOrEqual(card!.bottom)
    await confirmButton(page).scrollIntoViewIfNeeded()
    await expect(confirmButton(page)).toBeInViewport({ ratio: 1 })

    await nameField(page).fill('Mario')
    await confirmButton(page).click()
    await expect(confirmation(page)).toBeVisible()
    if (text === '100%' && height > 800) await expect.poll(excess).toBeLessThanOrEqual(0)
  })
}
