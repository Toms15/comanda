import { expect, test } from '@playwright/test'
import { login } from './login'

const areas = [
  { role: 'cashier', path: '/cassa', title: 'Cassa' },
  { role: 'operator', path: '/operatore', title: 'Operatore' },
  { role: 'admin', path: '/admin', title: 'Admin' },
]

for (const area of areas) {
  test(`${area.role} sees only their own area`, async ({ page }) => {
    await login(page, area.role)
    await expect(page.getByRole('heading', { name: area.title })).toBeVisible()
    await expect(page).toHaveURL(area.path)

    for (const other of areas) {
      await page.goto(other.path)
      await expect(page.getByRole('heading', { name: area.title })).toBeVisible()
      await expect(page).toHaveURL(area.path)

      const response = await page.request.get(`/api/${other.role}`, { headers: { Referer: page.url() } })
      expect(response.status()).toBe(other === area ? 204 : 403)
    }
  })
}

test('wrong credentials are explained and logging out closes the area', async ({ page }) => {
  await login(page, 'cashier', 'errata')
  await expect(page.getByRole('alert')).toHaveText('Nome utente o password non corretti. Controlla e riprova.')

  await login(page, 'cashier')
  await page.getByRole('button', { name: 'Esci', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Accedi a Comanda' })).toBeVisible()

  await page.goto('/cassa')
  await expect(page).toHaveURL('/accesso')
})

test('the API never answers with the app shell', async ({ request }) => {
  for (const path of ['/api/sconosciuta', '/sanctum/sconosciuta']) {
    const response = await request.get(path)
    expect(response.status()).toBe(404)
    expect(response.headers()['content-type']).toContain('application/json')
  }
})

test('an old problem disappears as soon as the user tries again', async ({ page }) => {
  let answer = () => {}
  const held = new Promise<void>((resolve) => (answer = resolve))
  const problem = page.getByRole('alert')

  await login(page, 'cashier', 'errata')
  await expect(problem).toBeVisible()

  await page.route('**/api/login', async (route) => {
    await held
    await route.continue()
  })
  await page.getByLabel('Password').fill(process.env.E2E_PASSWORD!)
  await page.getByRole('button', { name: 'Accedi' }).click()
  await expect(problem).toBeHidden()
  answer()
  await expect(page.getByRole('heading', { name: 'Cassa' })).toBeVisible()

  await page.route('**/api/logout', (route) => route.abort())
  await page.getByRole('button', { name: 'Esci', exact: true }).click()
  await expect(problem).toBeVisible()

  await page.route('**/api/logout', () => {})
  await page.getByRole('button', { name: 'Esci', exact: true }).click()
  await expect(problem).toBeHidden()
})
