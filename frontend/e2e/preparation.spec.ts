import { expect, test, type Locator, type Page } from '@playwright/test'
import { closeOtherDevices, openAdmin } from './admin'
import { cards, cart, nameField, openOperator, order, tile, unique } from './cashier'
import { openKitchen, type Example } from './kitchen'
import { login } from './login'
import { freeDatabase, keepDatabaseBusy, readyOffline } from './offline'

test.afterEach(closeOtherDevices)

const list = (page: Page, name: string) => page.getByRole('region', { name, exact: true })
/** The numbers of the orders in a list. */
const numbers = async (page: Page, name: string) =>
  (await list(page, name).getByRole('heading', { level: 4 }).allTextContents()).map((text) => Number(text.replace('Ordine ', '')))
/** Again if the orders of the other tests have just moved something: then a tap does not count. */
const press = (card: Locator, name: string, moved: Locator) =>
  expect(async () => {
    if (!(await moved.isVisible())) await card.getByRole('button', { name }).click({ timeout: 1000 })
    await expect(moved).toBeVisible({ timeout: 700 })
  }).toPass()
const undo = (page: Page) => page.getByRole('button', { name: 'Annulla ultima azione' })

test('an order goes from new to delivered without network, and everybody knows once it is back', async ({ page, browser }) => {
  const [food, drink] = [unique('Salamella'), unique('Acqua')]
  const customer = unique('Zoë')
  const admin = await openAdmin(browser)
  await admin.addProduct(food, 550)
  await admin.addProduct(drink, 100)
  await login(page, 'cashier')
  await tile(page, drink).click()
  await tile(page, drink).click()
  const number = await order(page, food, customer)
  const operator = await openOperator(browser)
  const card = cards(operator, customer)
  const at = (name: string) => list(operator, name).locator(card)
  await expect(at('Nuovi')).toBeVisible()
  await expect(list(operator, 'Da preparare').getByRole('listitem').filter({ hasText: drink })).toContainText('2')
  await readyOffline(operator)

  await operator.context().setOffline(true)
  await press(card, 'Inizia', at('In preparazione'))
  await expect(list(operator, 'Da preparare')).toContainText(drink)
  await press(card, 'È pronto', at('Pronti'))
  await expect(list(operator, 'Da preparare')).not.toContainText(drink)
  // Food and drinks together: there is no other way to deliver.
  await expect(card).toContainText(food)
  await expect(card).toContainText(`2 ×${drink}`)
  await press(card, 'Consegna tutto', operator.getByText('ora «Consegnato»'))
  await expect(card).toHaveCount(0)

  // Closed and opened again, it can still be undone.
  await operator.reload()
  await expect(operator.getByText(`n. ${number} ${customer}`)).toBeVisible()
  await expect(operator.getByText('ora «Consegnato», prima «Pronto»')).toBeVisible()
  await undo(operator).click()
  await expect(at('Pronti')).toBeVisible()
  await expect(undo(operator)).toBeDisabled()
  await expect(operator.getByText('Operazioni in coda: 4')).toBeVisible()

  await tile(page, food).click()
  await nameField(page).fill(customer)
  const sameName = cart(page).getByRole('status').filter({ hasText: `n. ${number}` })
  await expect(sameName).toBeVisible()
  await operator.context().setOffline(false)
  await expect(operator.getByText('Operazioni in coda: 0')).toBeVisible({ timeout: 20_000 })
  const other = await openOperator(browser)
  await expect(list(other, 'Pronti').locator(cards(other, customer))).toBeVisible()
  await expect(undo(other)).toBeDisabled()

  await press(card, 'Consegna tutto', operator.getByText('ora «Consegnato»'))
  await expect(cards(other, customer)).toHaveCount(0)
  await expect(sameName).toBeHidden()
})

test('a nervous finger moves one order by one step, and never the one that comes under it', async ({ page }) => {
  // The time is the test's: on a busy computer the taps would be further apart, as those of a calm finger.
  await page.clock.install()
  const kitchen = await openKitchen(page, Array.from({ length: 6 }, () => ({})))
  const button = page.getByRole('button', { name: 'Inizia il n. 1', exact: true })
  const { x, y, width, height } = (await button.boundingBox())!
  await page.clock.pauseAt(Date.now() + 60_000)
  /** In small steps, each with some real time: the local database needs both to save and to tell the page. */
  const pass = async (ms: number) => {
    for (let step = 0; step < 10; step++) {
      await page.clock.runFor(ms / 10)
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
  }
  const inPreparation = async () => {
    await pass(10)
    return numbers(page, 'In preparazione')
  }
  // Where the button of the next order will be, tapped before and after it gets there.
  for (let tap = 0; tap < 8; tap++) {
    await page.mouse.click(x + width / 2, y + height / 2)
    if (tap === 1) await expect.poll(inPreparation, { intervals: [20] }).toEqual([1])
    await pass(150)
  }
  expect(await numbers(page, 'Nuovi')).toEqual([2, 3, 4, 5, 6])
  expect(await numbers(page, 'In preparazione')).toEqual([1])

  // Once the finger has stopped, the next one can be moved.
  await pass(500)
  await page.mouse.click(x + width / 2, y + height / 2)
  await expect.poll(inPreparation, { intervals: [20] }).toEqual([1, 2])
  await page.clock.resume()
  await expect.poll(() => kitchen.sent.filter(({ type }) => type === 'order.status').map(({ data }) => [data.status, data.sequence])).toEqual([
    ['preparing', 1],
    ['preparing', 1],
  ])

  // Neither does undoing twice.
  await undo(page).dblclick()
  await expect.poll(() => numbers(page, 'Nuovi')).toEqual([2, 3, 4, 5, 6])
  expect(await numbers(page, 'In preparazione')).toEqual([1])
})

test('an older mistake is corrected from the order itself', async ({ page }) => {
  await openKitchen(page, [{ status: 'delivered' }, { status: 'ready' }, {}])
  await page.getByRole('button', { name: 'Riporta il n. 2 in «In preparazione»' }).click()
  await expect.poll(() => numbers(page, 'In preparazione')).toEqual([2])
  await page.getByRole('button', { name: /^Consegnati/ }).click()
  await page.waitForTimeout(700)
  await page.getByRole('button', { name: 'Riporta il n. 1 in «Pronti»' }).click()
  await page.getByRole('button', { name: 'In corso' }).click()
  await expect.poll(() => numbers(page, 'Pronti')).toEqual([1])
})

test('with the keyboard the focus follows the order', async ({ page }) => {
  await openKitchen(page, [{}, {}])
  await page.getByRole('button', { name: 'Inizia il n. 1' }).focus()
  await page.keyboard.press('Enter')
  await expect(list(page, 'In preparazione').getByRole('listitem').first()).toBeFocused()
})

const busy: Example[] = [
  ...Array.from({ length: 300 }, () => ({ status: 'delivered', minutesAgo: 90 })),
  ...Array.from({ length: 60 }, (_, index) => ({
    status: [undefined, 'preparing', 'ready'][index % 3],
    minutesAgo: 60 - index,
    lines: [['Salamella', 2], ['Patatine', 1], ['Acqua naturale', 3]] as [string, number][],
  })),
]

for (const [device, width, height] of [['iPad', 1080, 810], ['iPad portrait', 810, 1080], ['iPhone', 390, 844], ['small iPhone', 320, 568]] as const) {
  test(`with 60 open orders and 300 delivered, ${device} stays quick and nothing is out of reach`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await openKitchen(page, busy)
    const first = page.getByRole('button', { name: 'Inizia il n. 301' })
    if (height > 800) await expect(first).toBeInViewport({ ratio: 1 })
    await expect(undo(page)).toBeInViewport({ ratio: 1 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    const place = await undo(page).boundingBox()

    // From the tap to the screen, in the page itself.
    const elapsed = await first.evaluate(
      (button: HTMLElement) =>
        new Promise<number>((resolve) => {
          const started = performance.now()
          new MutationObserver((_, observer) => {
            if (button.isConnected) return
            observer.disconnect()
            requestAnimationFrame(() => resolve(performance.now() - started))
          }).observe(document.body, { subtree: true, childList: true })
          button.click()
        }),
    )
    expect(elapsed).toBeLessThan(500)
    await expect(undo(page)).toBeEnabled()
    expect(await undo(page).boundingBox()).toEqual(place)

    await page.getByRole('button', { name: /^Consegnati/ }).click()
    await expect(page.locator('ol > li')).toHaveCount(30)
    await expect(page.locator('ol > li').first()).toContainText('300')
    await page.getByRole('button', { name: 'Mostra i precedenti' }).click()
    await expect(page.locator('ol > li')).toHaveCount(60)
  })
}

test('a tap on an order that has not moved works at once, whatever has just been done elsewhere', async ({ page }) => {
  await openKitchen(page, [{ status: 'ready' }, { status: 'preparing' }, {}, {}])
  const actions = ['Consegna tutto il n. 1', 'Inizia il n. 4', 'È pronto il n. 2', 'Inizia il n. 3']
  const places = await Promise.all(actions.map(async (name) => (await page.getByRole('button', { name }).boundingBox())!))
  for (const { x, y, width, height } of places) {
    await page.mouse.click(x + width / 2, y + height / 2)
    await page.waitForTimeout(100)
  }
  await expect.poll(() => numbers(page, 'In preparazione')).toEqual([3, 4])
  expect(await numbers(page, 'Pronti')).toEqual([2])
  expect(await numbers(page, 'Nuovi')).toEqual([])
})

test('an order that slides under the finger because of a sync looks blocked, and is not moved', async ({ page }) => {
  const kitchen = await openKitchen(page, [{}, {}, {}, { status: 'ready' }])
  // The tap on its way lands in the very moment another order takes the place of the first.
  await page.getByRole('button', { name: 'Inizia il n. 1' }).evaluate((button: HTMLElement) => {
    const { x, y, width, height } = button.getBoundingClientRect()
    const landed = new Promise<string[]>((resolve) => {
      new MutationObserver((_, observer) => {
        if (button.isConnected) return
        observer.disconnect()
        requestAnimationFrame(() => {
          const under = document.elementFromPoint(x + width / 2, y + height / 2)!.closest('button')!
          under.click()
          const other = [...document.querySelectorAll('button')].find((item) => item.textContent!.includes('Consegna tutto'))!
          other.click()
          resolve([under, other].map((item) => `${item.textContent!.trim()}: ${item.ariaDisabled === 'true' ? 'bloccato' : 'attivo'}`))
        })
      }).observe(document.body, { subtree: true, childList: true })
    })
    Object.assign(window, { landed })
  })
  kitchen.status(1, 'delivered')
  expect(await page.evaluate(() => (window as unknown as { landed: Promise<string[]> }).landed)).toEqual(['Inizia il n. 2: bloccato', 'Consegna tutto il n. 4: attivo'])
  await expect.poll(() => numbers(page, 'Pronti')).toEqual([])
  expect(await numbers(page, 'Nuovi')).toEqual([2, 3])

  // It looks free again as soon as it is.
  const next = page.getByRole('button', { name: 'Inizia il n. 2' })
  await expect(next).not.toHaveAttribute('aria-disabled', 'true')
  await next.click()
  await expect.poll(() => numbers(page, 'In preparazione')).toEqual([2])
})

for (const [device, width, height] of [['iPad', 1080, 810], ['iPhone', 390, 844]] as const) {
  test(`on ${device} a slow or failed save is told, and nothing moves`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await openKitchen(page, [{}, {}])
    const start = page.getByRole('button', { name: 'Inizia il n. 1' })
    const place = await start.boundingBox()
    await keepDatabaseBusy(page)
    await start.click()
    const warning = page.getByRole('alert')
    await expect(warning).toContainText('Sto ancora salvando il n. 1: aspetta.', { timeout: 6000 })
    await expect(warning).toBeInViewport({ ratio: 1 })
    expect(await start.boundingBox()).toEqual(place)
    await expect(start).toHaveAttribute('aria-disabled', 'true')
    await freeDatabase(page)
    await expect(warning).toBeHidden()
    await expect(page.getByText('ora «In preparazione»')).toBeVisible()

    await page.evaluate(() => {
      IDBObjectStore.prototype.add = () => {
        throw new DOMException('Full', 'QuotaExceededError')
      }
    })
    const other = page.getByRole('button', { name: 'Inizia il n. 2' })
    await expect(other).not.toHaveAttribute('aria-disabled', 'true')
    await other.click()
    await expect(warning).toContainText('Non salvato: riprova.')
    await expect(warning).toBeInViewport({ ratio: 1 })
    await expect(other).toBeVisible()
  })
}

test('a new order out of sight is announced until it is seen, and nothing moves', async ({ page }) => {
  const kitchen = await openKitchen(page, Array.from({ length: 8 }, () => ({})))
  const column = list(page, 'Nuovi')
  const sign = column.getByRole('status')
  const start = page.getByRole('button', { name: 'Inizia il n. 1', exact: true })
  await expect(start).toBeVisible()
  await expect(sign).toBeEmpty()
  const place = await start.boundingBox()
  kitchen.create(9)
  await expect(sign).toHaveText('1 arrivato')
  kitchen.create(10)
  await expect(sign).toHaveText('2 arrivati')
  expect(await start.boundingBox()).toEqual(place)
  await column.getByRole('button', { name: 'Inizia il n. 10' }).scrollIntoViewIfNeeded()
  await expect(sign).toBeEmpty()

  // On a small screen it is told also while looking at something else.
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: /Pronti/ }).click()
  const tab = page.getByRole('button', { name: /Nuovi/ })
  await expect(tab).not.toContainText('arrivat')
  const tabPlace = await tab.boundingBox()
  kitchen.create(11)
  await expect(tab).toContainText('1 arrivato')
  expect(await tab.boundingBox()).toEqual(tabPlace)
})

test('a card is as tall however long the wait, even with the longest number', async ({ page }) => {
  await openKitchen(page, [700, 599, 70, 59, 0].map((minutesAgo) => ({ number: 999_999, customer: 'Zoë', minutesAgo })))
  await expect(page.locator('ol > li')).toHaveCount(5)
  const heights = await page.locator('ol > li').evaluateAll((cards) => cards.map((card) => card.getBoundingClientRect().height))
  expect(new Set(heights).size).toBe(1)
})
