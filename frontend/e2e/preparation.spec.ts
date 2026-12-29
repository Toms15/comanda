import { expect, test, type Locator, type Page } from '@playwright/test'
import { closeOtherDevices, openAdmin } from './admin'
import { cards, cart, nameField, openOperator, order, tile, unique } from './cashier'
import { openKitchen, type Example } from './kitchen'
import { login } from './login'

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
  await expect.poll(() => operator.evaluate(() => navigator.serviceWorker.controller?.state)).toBe('activated')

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
  const kitchen = await openKitchen(page, Array.from({ length: 6 }, () => ({})))
  const button = page.getByRole('button', { name: 'Inizia il n. 1', exact: true })
  const { x, y, width, height } = (await button.boundingBox())!
  // Where the button of the next order will be, tapped before and after it gets there.
  for (let tap = 0; tap < 8; tap++) {
    await page.mouse.click(x + width / 2, y + height / 2)
    await page.waitForTimeout(150)
  }
  expect(await numbers(page, 'Nuovi')).toEqual([2, 3, 4, 5, 6])
  expect(await numbers(page, 'In preparazione')).toEqual([1])

  // Once the finger has stopped, the next one can be moved.
  await page.waitForTimeout(500)
  await page.mouse.click(x + width / 2, y + height / 2)
  await expect.poll(() => numbers(page, 'In preparazione')).toEqual([1, 2])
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
