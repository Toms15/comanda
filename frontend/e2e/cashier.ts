import { expect, type Browser, type Page } from '@playwright/test'
import { login } from './login'

/** Every test shares the server, so each one has names of its own. */
export const unique = (name: string) => `${name} ${Math.random().toString(36).slice(2, 7)}`

let cashiers = 0
/**
 * A cashier with a block of slips of its own. The tests share the evening: with the same numbers, each would be asked about
 * the orders of the others.
 */
export async function openCashier(page: Page, enter = (page: Page) => login(page, 'cashier')) {
  await enter(page)
  await expect(cart(page)).toBeVisible()
  // The evening has just arrived: for an instant the screen does not answer, as after any change of screen.
  await expect(page.locator('main [inert]')).toHaveCount(0)
  await page.evaluate(
    (last) =>
      new Promise<void>((done) => {
        const opening = indexedDB.open('comanda')
        opening.onsuccess = () => {
          const transaction = opening.result.transaction(['evenings', 'meta'], 'readwrite')
          transaction.objectStore('evenings').getAll().onsuccess = (event) => {
            const evenings = (event.target as IDBRequest).result.filter(({ open }: { open?: object }) => open)
            const { id } = evenings.sort((a: { open: { at: number } }, b: { open: { at: number } }) => b.open.at - a.open.at)[0]
            transaction.objectStore('meta').put({ evening: id, last }, 'numbering')
          }
          transaction.oncomplete = () => {
            opening.result.close()
            // Dexie reads again whatever is on the screen.
            dispatchEvent(new CustomEvent('x-storagemutated-1', { detail: { all: { d: 1, from: -Infinity, to: [[]] } } }))
            done()
          }
        }
      }),
    100_000 + 10_000 * (Number(process.env.TEST_WORKER_INDEX) % 80) + 100 * (cashiers++ % 100),
  )
}

export async function openOperator(browser: Browser) {
  const page = await (await browser.newContext()).newPage()
  await login(page, 'operator')
  await expect(page.getByRole('heading', { name: 'Ordini' })).toBeVisible()
  return page
}

/** The cards of the orders with this customer. */
export const cards = (page: Page, customer: string) => page.locator('ol > li').filter({ hasText: customer })
export const tile = (page: Page, product: string) => page.getByRole('button', { name: product }).and(page.locator('ul button.text-left'))
export const cart = (page: Page) => page.getByRole('region', { name: 'Foglietto' })
export const confirmButton = (page: Page) => page.getByRole('button', { name: 'Conferma ordine' })
export const confirmation = (page: Page) => page.getByRole('region', { name: 'Ordine confermato' })
/** Known only once confirmed: before, the orders of the other tests arriving on this new device may move it on. */
export const confirmedNumber = async (page: Page) => /n\. (\d+)/.exec((await confirmation(page).textContent())!)![1]!
export const nameField = (page: Page) => page.getByLabel('Nome del cliente')
/** What the cashier has to read when the price list changes under an open cart. */
export const notice = (page: Page) => page.getByRole('alert').filter({ hasText: 'Ho visto' })
/** The total, with the number of items beside it. */
export const expectTotal = (page: Page, euros: string, items: number) =>
  expect(cart(page)).toContainText(`Totale${items === 0 ? '' : ` · ${items} ${items === 1 ? 'pezzo' : 'pezzi'}`}${euros} €`)

/** As on iOS: the keyboard covers the page, and only the visual viewport gets smaller, moved to show the field. */
export const simulateKeyboard = (page: Page) =>
  page.addInitScript(() => {
    const viewport = Object.assign(new EventTarget(), { height: innerHeight, offsetTop: 0, scale: 1 })
    Object.defineProperty(window, 'visualViewport', { value: viewport })
  })
export const setKeyboard = (page: Page, height: number, offsetTop: number) =>
  page.evaluate((change) => Object.assign(window.visualViewport!, change).dispatchEvent(new Event('resize')), { height, offsetTop })

export async function order(page: Page, product: string, customer: string) {
  await tile(page, product).click()
  await nameField(page).fill(customer)
  await confirmButton(page).click()
  await expect(confirmation(page)).toContainText(customer)
  const number = await confirmedNumber(page)
  await page.getByRole('button', { name: 'Nuovo ordine' }).click()
  return number
}

/** What the orders of this customer say in the database of this device. */
export const stored = (page: Page, customer: string) =>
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
