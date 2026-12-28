import type { Page } from '@playwright/test'

export async function login(page: Page, username: string, password = process.env.E2E_PASSWORD!) {
  await page.goto('/')
  await page.getByLabel('Nome utente').fill(username)
  await page.getByLabel('Password').fill(password)
  await page.getByRole('button', { name: 'Accedi' }).click()
}
