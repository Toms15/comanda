import { expect, type Browser } from '@playwright/test'
import { login } from './login'

/** The test server answers one request at a time: on a busy machine it can stay still for some seconds. */
export const FROM_SERVER = { timeout: 15_000 }

/** Changes the price list as the admin's device does, from a session of its own. */
export async function openAdmin(browser: Browser) {
  const context = await browser.newContext()
  const page = await context.newPage()
  await login(page, 'admin')
  await expect(page.getByRole('heading', { name: 'Listino' })).toBeVisible(FROM_SERVER)

  const send = async (method: string, path: string, data: unknown) => {
    const token = (await context.cookies()).find(({ name }) => name === 'XSRF-TOKEN')!.value
    const response = await page.request.fetch(`/api/admin/${path}`, {
      method,
      data,
      headers: { Accept: 'application/json', Referer: page.url(), 'X-XSRF-TOKEN': decodeURIComponent(token) },
    })
    expect(response.status()).toBe(200)
    return (await response.json()).categories as { id: number; name: string; products: { id: number; name: string }[] }[]
  }
  return {
    /** Adds a category with one product, and returns how to change that product. */
    async addProduct(name: string, price_cents: number) {
      const group = `Categoria ${name}`
      const find = (list: Awaited<ReturnType<typeof send>>) => list.find((category) => category.name === group)!
      const category_id = find(await send('POST', 'categories', { name: group })).id
      const { id } = find(await send('POST', 'products', { category_id, name, price_cents })).products[0]!
      return (fields: Record<string, unknown>) => send('PATCH', `products/${id}`, fields)
    },
  }
}
