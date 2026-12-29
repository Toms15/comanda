import type { Page } from '@playwright/test'
import { login } from './login'

const EVENING = 'e0000000-0000-4000-8000-000000000001'
const DEVICE = 'd0000000-0000-4000-8000-000000000001'
const START = Date.UTC(2026, 7, 14, 18)
const idOf = (kind: string, number: number) => `${kind}0000000-0000-4000-8000-${String(number).padStart(12, '0')}`

export type Example = { number?: number; customer?: string; note?: string; status?: string; minutesAgo?: number; lines?: [name: string, quantity: number][] }

/**
 * An operator's device whose server only has these orders, numbered from 1: so nothing arrives from the other tests.
 * It accepts what it is sent, until `offline` says otherwise.
 */
export async function openKitchen(page: Page, examples: Example[]) {
  const products = [...new Set(examples.flatMap(({ lines = [['Salamella', 1]] }) => lines.map(([name]) => name)))]
  const now = Date.now()
  const operation = (id: string, type: string, author: string, at: number, data: object) => ({
    type: 'operation',
    data: { id, type, author, device: DEVICE, at, data },
  })
  const entries = [
    operation(EVENING, 'evening.open', 'cashier', START, { first_number: 1 }),
    ...examples.flatMap(({ number: slip, customer, note, status, minutesAgo = 5, lines = [['Salamella', 1]] }, index) => {
      const number = index + 1
      const id = idOf('a', number)
      const at = now - minutesAgo * 60_000 + index
      return [
        operation(id, 'order.create', 'cashier', at, {
          evening_id: EVENING,
          number: slip ?? number,
          customer: customer ?? `Cliente ${number}`,
          ...(note && { note }),
          lines: lines.map(([name, quantity]) => ({ product_id: products.indexOf(name) + 1, name, price_cents: 500, quantity })),
        }),
        operation(idOf('c', number), 'order.received', 'operator', at, { order_id: id }),
        ...(status ? [operation(idOf('f', number), 'order.status', 'operator', at + 1, { order_id: id, status, sequence: 1 })] : []),
      ]
    }),
  ]
  /** Something the server has to say at the next request, as if it came from another device. */
  const arrive = (item: (typeof entries)[number]) => void entries.push(item)
  const status = (number: number, status: string, sequence = 5) =>
    arrive(operation(crypto.randomUUID(), 'order.status', 'operator', now, { order_id: idOf('a', number), status, sequence }))
  const create = (number: number) =>
    arrive(
      operation(idOf('a', number), 'order.create', 'cashier', Date.now(), {
        evening_id: EVENING,
        number,
        customer: `Cliente ${number}`,
        lines: [{ product_id: 1, name: products[0], price_cents: 500, quantity: 1 }],
      }),
    )
  const kitchen = { offline: false, sent: [] as { type: string; data: Record<string, unknown> }[], status, create }
  await page.route('**/api/sync', (route) => {
    if (kitchen.offline) return route.abort()
    const { cursor, operations = [] } = route.request().postDataJSON()
    kitchen.sent.push(...operations)
    const accepted = operations.map(({ id }: { id: string }) => id)
    const news = entries.slice(cursor)
    return route.fulfill({ json: { accepted, refused: [], entries: news, cursor: entries.length, more: false } })
  })
  await login(page, 'operator')
  return kitchen
}
