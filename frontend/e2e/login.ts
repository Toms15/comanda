import type { Page } from '@playwright/test'

const fillIn = async (page: Page, username: string, password: string) => {
  await page.goto('/')
  await page.getByLabel('Nome utente').fill(username)
  await page.getByLabel('Password').fill(password)
  await page.getByRole('button', { name: 'Accedi' }).click()
}

/**
 * On one server many tests work at once as the cashier and as the operator, while only one device of each can. So these do not
 * say which device they are, as the apps made before the seats: the server leaves them alone. Whoever is replaced is up to
 * `takeover.spec.ts`, whose devices do say it.
 */
export async function login(page: Page, username: string, password = process.env.E2E_PASSWORD!) {
  // Also for the other tabs of the same device.
  await page.context().addInitScript(() => {
    const { fetch } = window
    window.fetch = (input, init) => {
      if (input !== '/api/sync' || typeof init?.body !== 'string') return fetch(input, init)
      const { seat: _seat, ...body } = JSON.parse(init.body)
      return fetch(input, { ...init, body: JSON.stringify(body) })
    }
  })
  await fillIn(page, username, password)
}

/** As a real device. */
export const loginAsDevice = (page: Page, username: string) => fillIn(page, username, process.env.E2E_PASSWORD!)
