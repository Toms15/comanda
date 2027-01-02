import { expect, test } from '@playwright/test'
import { confirmation, confirmButton, nameField, tile } from './cashier'
import { panel, question, takeOver } from './devices'
import { fakeDevice } from './device'
import { made, openKitchen } from './kitchen'

test('the last order stays on the screen of the device that was replaced, with its change', async ({ page }) => {
  const kitchen = await openKitchen(page, [], { stock: [{ name: 'Piadina' }], role: 'cashier' })
  await tile(page, 'Piadina').click()
  await nameField(page).fill('Ugo')
  await confirmButton(page).click()
  await expect(confirmation(page)).toContainText('Ugo')
  kitchen.replace()

  await expect(page.getByRole('button', { name: 'Ordini' })).toBeDisabled()
  await expect(confirmation(page)).toContainText('Ugo')
  await page.getByRole('button', { name: 'Nuovo ordine' }).click()
  await expect(panel(page)).toHaveText('Questo dispositivo è stato sostituito')
  await expect(page.getByRole('region', { name: 'Ordine non confermato' })).toBeHidden()
  expect(made(kitchen).map(({ type }) => type)).toEqual(['order.create'])
})

test('the operator who was replaced neither receives nor signals the orders, until the seat is theirs again', async ({ page }) => {
  await fakeDevice(page)
  const device = () => page.evaluate(() => (window as unknown as { device: { signals: number; held: number } }).device)
  const receipts = () => made(kitchen).filter(({ type }) => type === 'order.received').length
  const kitchen = await openKitchen(page, [], { stock: [{ name: 'Crescentina' }] })
  await page.getByRole('button', { name: /Inizia servizio/ }).filter({ visible: true }).click()
  await expect(page.getByRole('button', { name: /In servizio/ }).filter({ visible: true })).toBeVisible()
  await expect.poll(async () => (await device()).held).toBe(1)
  kitchen.replace()
  await expect(panel(page)).toHaveText('Questo dispositivo è stato sostituito')
  await expect.poll(async () => (await device()).held).toBe(0)
  const { signals } = await device()

  const received = page.waitForResponse(async (response) => response.url().includes('/api/sync') && (await response.text()).includes('Cliente 1'))
  kitchen.create(1)
  await received
  // A whole round more: whatever it had to say would have been sent.
  await page.waitForResponse('**/api/sync')
  await expect(page.getByText('Cliente 1')).toHaveCount(0)
  expect(receipts()).toBe(0)
  expect((await device()).signals).toBe(signals)

  await expect(page.locator('main [inert]')).toHaveCount(0)
  await takeOver(page)
  await expect(page.locator('ol > li').filter({ hasText: 'Cliente 1' })).toBeVisible()
  await expect.poll(receipts).toBe(1)
})

test('before taking over, nothing is promised about the other device, also on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const kitchen = await openKitchen(page, [], { stock: [{ name: 'Piadina' }], role: 'cashier' })
  kitchen.replace({ seen_ago: 1_260_000, queued: 3 })
  await page.getByRole('button', { name: 'Usa questo dispositivo…' }).click()
  await expect(question(page)).toContainText("L'altro dispositivo non si sente da 21 minuti")
  await expect(question(page)).toContainText('In quel momento aveva ancora 3 operazioni da inviare.')
  await expect(question(page)).toContainText('può continuare a lavorare finché non si collega, e anche dopo se la sua app non è aggiornata')
  await expect(question(page).getByRole('button', { name: 'Subentra' })).toBeInViewport({ ratio: 1 })
  await question(page).getByRole('button', { name: 'Annulla' }).click()
  await expect(panel(page)).toBeVisible()
})
