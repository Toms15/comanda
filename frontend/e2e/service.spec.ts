import { expect, test, type Page } from '@playwright/test'
import { allowSound, fakeDevice, held, interruptSound, setHidden, signals } from './device'
import { openKitchen } from './kitchen'

const service = (page: Page) => page.getByRole('button', { name: /Inizia servizio|In servizio|Suono fermo/ })
const frame = (page: Page) => page.locator('[data-new-order-frame]')
const spoken = (page: Page) => page.getByRole('status').filter({ hasText: /^(Nuovo ordine:|\d+ nuovi ordini:)/ })
const marks = (page: Page) => page.locator('[data-new]')
const start = async (page: Page) => {
  await service(page).click()
  await expect(service(page)).toContainText('Suono attivo')
}

/** One second at a time, so that what the app does in between has the time to happen. */
const pass = async (page: Page, seconds: number) => {
  for (let second = 0; second < seconds; second++) await page.clock.runFor(1000)
}

test('once the service has started, each new order is heard and seen once', async ({ page }) => {
  await fakeDevice(page)
  const kitchen = await openKitchen(page, [{}, {}])
  await expect(service(page)).toContainText('Inizia servizio')
  await expect(frame(page)).toBeHidden()
  await start(page)
  expect(await signals(page)).toBe(1)

  kitchen.create(3)
  await expect(frame(page)).toBeVisible()
  await expect(spoken(page)).toHaveText('Nuovo ordine: n. 3, Cliente 3')
  await expect(page.locator('#order-a0000000-0000-4000-8000-000000000003 [data-new]')).toBeVisible()
  await expect.poll(() => signals(page)).toBe(2)
  // Sent again.
  kitchen.create(3)
  await page.waitForTimeout(3500)
  expect(await signals(page)).toBe(2)

  // Nor after opening the app again, when the sound needs another tap and the button says so.
  await page.reload()
  await expect(service(page)).toContainText('Suono spento')
  await page.waitForTimeout(500)
  await expect(frame(page)).toBeHidden()
  await start(page)
  expect(await signals(page)).toBe(1)
})

test('many orders together are one signal, and each one is marked', async ({ page }) => {
  await page.clock.install()
  await fakeDevice(page)
  const kitchen = await openKitchen(page, [{}])
  await start(page)
  for (let number = 2; number <= 4; number++) kitchen.create(number)
  await expect(spoken(page)).toHaveText('3 nuovi ordini: n. 2, n. 3, n. 4')
  await expect(marks(page)).toHaveCount(3)
  await pass(page, 3)
  expect(await signals(page)).toBe(2)
  await pass(page, 9)
  await expect(frame(page)).toBeHidden()
  await expect(marks(page).filter({ visible: true })).not.toHaveCount(3)
})

test('without the sound a new order is seen all the same, also over the stock, and nothing moves', async ({ page }) => {
  await fakeDevice(page)
  const kitchen = await openKitchen(page, [{}], { stock: [{ name: 'Salamella' }] })
  const button = page.getByRole('button', { name: 'Inizia il n. 1', exact: true })
  const place = await button.boundingBox()
  kitchen.create(2)
  await expect(frame(page)).toBeVisible()
  expect(await button.boundingBox()).toEqual(place)
  expect(await signals(page)).toBe(0)
  // The frame lets every tap through.
  await page.getByRole('button', { name: 'Scorte' }).click()
  kitchen.create(3)
  await expect(page.getByRole('dialog')).toContainText('1 nuovo ordine')
  await expect(frame(page)).toBeVisible()
})

for (const [name, open] of [
  ['about the screen', (page: Page) => page.getByRole('button', { name: 'Schermo: leggi qui' }).click()],
  ['about the service', (page: Page) => service(page).click()],
  ['of the stock', (page: Page) => page.getByRole('button', { name: 'Scorte' }).click()],
] as const) {
  test(`behind the window ${name} a new order has not been seen yet`, async ({ page }) => {
    await page.clock.install()
    await fakeDevice(page, { wakeLock: 'missing' })
    const kitchen = await openKitchen(page, [{}], { stock: [{ name: 'Salamella' }] })
    await start(page)
    await open(page)
    await expect(page.getByRole('dialog')).toBeVisible()
    kitchen.create(2)
    await expect(frame(page)).toBeVisible()
    // Beyond the time for which one that has been seen is marked.
    await pass(page, 12)
    await expect(frame(page)).toBeHidden()
    await pass(page, 2)
    await expect(marks(page)).toHaveCount(1)
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toBeHidden()
    await expect(marks(page).filter({ visible: true })).toHaveCount(1)
    await pass(page, 12)
    await expect(marks(page)).toHaveCount(0)
  })
}

for (const [width, height] of [[1080, 810], [810, 1080], [390, 844]] as const) {
  test(`at ${width} pixels the frame does not cover the last sync`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await fakeDevice(page, { wakeLock: 'missing' })
    const kitchen = await openKitchen(page, [{}])
    await expect(page.getByRole('button', { name: 'Schermo: leggi qui' })).toBeVisible()
    kitchen.create(2)
    await expect(frame(page)).toBeVisible()
    const thick = await frame(page).evaluate((element) =>
      [element, ...element.children].reduce((sum, part) => sum + parseFloat(getComputedStyle(part).borderTopWidth), 0),
    )
    const line = await page.getByText('Ultima sinc').boundingBox()
    expect(line!.y).toBeGreaterThanOrEqual(thick)
  })
}

test('trying the sound starts it afresh, in case it has become silent without saying so', async ({ page }) => {
  await fakeDevice(page)
  await openKitchen(page, [{}])
  await start(page)
  const before = await page.evaluateHandle(() => (window as unknown as { device: { audio: unknown } }).device.audio)
  await service(page).click()
  await page.getByRole('button', { name: 'Prova il suono' }).click()
  await expect.poll(() => signals(page)).toBe(2)
  await expect(page.getByRole('dialog')).toContainText('Il suono è attivo')
  expect(await page.evaluate((before) => (window as unknown as { device: { audio: unknown } }).device.audio === before, before)).toBe(false)
})

test('an order that arrives while the app is hidden is signalled when it is back', async ({ page }) => {
  await fakeDevice(page)
  const kitchen = await openKitchen(page, [{}])
  await start(page)
  await setHidden(page, true)
  await interruptSound(page)
  kitchen.create(2)
  await page.waitForTimeout(500)
  expect(await signals(page)).toBe(1)
  await allowSound(page)
  await setHidden(page, false)
  await expect(frame(page)).toBeVisible()
  await expect.poll(() => signals(page)).toBe(2)
})

test('when the sound is taken away it says so, and any tap brings it back', async ({ page }) => {
  await fakeDevice(page)
  const kitchen = await openKitchen(page, [{}, {}])
  await start(page)
  await interruptSound(page)
  await expect(service(page)).toContainText('Suono fermo')
  kitchen.create(3)
  await expect(frame(page)).toBeVisible()
  await service(page).click()
  await expect(page.getByRole('dialog', { name: 'Servizio' })).toContainText('I nuovi ordini arrivano e si vedono, ma non suonano.', { timeout: 10_000 })
  await page.getByRole('button', { name: 'Chiudi' }).first().click()

  await allowSound(page)
  await page.getByRole('button', { name: 'Inizia il n. 1' }).click()
  await expect(service(page)).toContainText('Suono attivo')
})

test('with reduced motion the signal stays still, and is as visible', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await fakeDevice(page)
  const kitchen = await openKitchen(page, [{}])
  await start(page)
  kitchen.create(2)
  await expect(frame(page)).toBeVisible()
  await page.waitForTimeout(200)
  expect(await frame(page).evaluate((element) => [getComputedStyle(element).opacity, element.getAnimations().filter(({ playState }) => playState === 'running').length])).toEqual(['1', 0])
  await expect.poll(() => signals(page)).toBe(2)
})

for (const role of ['cashier', 'operator']) {
  test(`the screen of the ${role} stays on, and is kept on again after coming back`, async ({ page }) => {
    await fakeDevice(page)
    await openKitchen(page, [{}], { role, stock: [{ name: 'Salamella' }] })
    await expect.poll(() => held(page)).toBe(1)
    await setHidden(page, true)
    expect(await held(page)).toBe(0)
    // Later than the attempt that follows a release: now only coming back can ask again.
    await page.waitForTimeout(1500)
    await setHidden(page, false)
    await expect.poll(() => held(page)).toBe(1)
  })

  test(`where the screen cannot be kept on, the ${role} is told how to change the settings`, async ({ page }) => {
    await fakeDevice(page, { wakeLock: 'missing' })
    await openKitchen(page, [{}], { role, stock: [{ name: 'Salamella' }] })
    const warning = page.getByRole('button', { name: 'Schermo: leggi qui' })
    await warning.click()
    const help = page.getByRole('dialog', { name: 'Lo schermo può spegnersi' })
    for (const text of ['Impostazioni', 'Schermo e luminosità', 'Blocco automatico', 'Mai', 'A fine evento rimetti il valore di prima']) await expect(help).toContainText(text)
    await help.getByRole('button', { name: 'Ho fatto' }).click()
    await expect(warning).toBeHidden()
    await page.reload()
    await expect(page.getByText('Operazioni in coda: 0')).toBeVisible()
    await expect(warning).toBeHidden()
  })
}

test('a refusal is told only after a tap, which is when browsers allow it', async ({ page }) => {
  await fakeDevice(page, { wakeLock: 'refused' })
  await openKitchen(page, [{}])
  const warning = page.getByRole('button', { name: 'Schermo: leggi qui' })
  await expect(page.getByRole('button', { name: 'Inizia il n. 1' })).toBeVisible()
  await expect(warning).toBeHidden()
  await page.getByRole('heading', { name: 'Nuovi', exact: true }).click()
  await expect(warning).toBeVisible()
})

test('with no evening and nothing to do the screen may go off, until the service starts', async ({ page }) => {
  await fakeDevice(page)
  await openKitchen(page, [], { evening: false })
  await expect(page.getByText('Nessun ordine')).toBeVisible()
  await page.waitForTimeout(300)
  expect(await held(page)).toBe(0)
  await start(page)
  expect(await held(page)).toBe(1)
  await service(page).click()
  await page.getByRole('button', { name: 'Termina servizio' }).click()
  await expect(service(page)).toContainText('Inizia servizio')
  expect(await held(page)).toBe(0)
})

for (const [role, width, height] of [['operator', 1080, 810], ['operator', 390, 844], ['cashier', 1080, 810], ['cashier', 390, 844]] as const) {
  test(`the warning about the screen moves nothing for the ${role} at ${width} pixels`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await fakeDevice(page, { wakeLock: 'refused' })
    await openKitchen(page, [{}], { role, stock: [{ name: 'Salamella' }] })
    const main = page.locator('main')
    await expect(page.getByText('Online', { exact: true }).first()).toBeVisible()
    await page.waitForTimeout(300)
    const place = await main.boundingBox()
    await page.locator('main').click({ position: { x: 4, y: 4 } })
    await expect(page.getByRole('button', { name: 'Schermo: leggi qui' })).toBeVisible()
    expect(await main.boundingBox()).toEqual(place)
  })
}

for (const [device, width, height] of [['iPad', 1080, 810], ['upright iPad', 810, 1080], ['iPhone', 390, 844], ['small iPhone', 320, 568]] as const) {
  test(`on ${device} the button of the service is in sight, as large in every state, and everything fits`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await fakeDevice(page)
    const kitchen = await openKitchen(page, [{}])
    await expect(service(page)).toBeInViewport({ ratio: 1 })
    await expect(page.getByText('Online', { exact: true }).first()).toBeVisible()
    const place = await service(page).boundingBox()
    expect(place!.height).toBeGreaterThanOrEqual(48)
    await start(page)
    expect(await service(page).boundingBox()).toEqual(place)
    await interruptSound(page)
    await expect(service(page)).toContainText('Suono fermo')
    expect(await service(page).boundingBox()).toEqual(place)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    // Nor does it move with the status of the network, which is as wide as its words.
    kitchen.offline = true
    await expect(page.getByText('Online', { exact: true })).toHaveCount(0, { timeout: 10_000 })
    expect(await service(page).boundingBox()).toEqual(place)
  })
}
