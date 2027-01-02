import { expect, type Browser, type Page } from '@playwright/test'
import { cart, confirmation, confirmButton, nameField, tile } from './cashier'
import { fakeDevice } from './device'
import { loginAsDevice } from './login'

/** In place of the work, on a device that is not the one at work. */
export const panel = (page: Page) => page.getByRole('heading', { name: /già attiv|sostituito/ })
export const question = (page: Page) => page.getByRole('dialog', { name: 'Lavorare da questo dispositivo?' })

export async function takeOver(page: Page) {
  await page.getByRole('button', { name: /^(Usa questo dispositivo|Torna a lavorare qui)…$/ }).click()
  await question(page).getByRole('button', { name: 'Subentra' }).click()
}

/** Enters as a device that says who it is, and takes the place of whoever was there before this test. */
export async function enter(page: Page, role: 'cashier' | 'operator', { working = true } = {}) {
  await fakeDevice(page)
  await loginAsDevice(page, role)
  const ready = role === 'cashier' ? cart(page) : page.getByRole('button', { name: 'Scorte' })
  await expect(panel(page).or(ready).first()).toBeVisible()
  if (working) {
    if (await panel(page).isVisible()) await takeOver(page)
    await expect(ready).toBeVisible()
  }
  await expect(page.locator('main [inert]')).toHaveCount(0)
}
export async function openDevice(browser: Browser, role: 'cashier' | 'operator', options?: { working?: boolean }) {
  const page = await (await browser.newContext()).newPage()
  await enter(page, role, options)
  return page
}
export async function sell(page: Page, product: string, customer: string) {
  await tile(page, product).click()
  await nameField(page).fill(customer)
  await confirmButton(page).click()
  await expect(confirmation(page)).toContainText(customer)
  await page.getByRole('button', { name: 'Nuovo ordine' }).click()
}
