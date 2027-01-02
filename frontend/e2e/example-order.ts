import type { OrderCreate } from '../src/operations'

/** An order of a cashier nobody has heard of, with as many lines as asked. */
export const exampleOrder = ({ number = 77, customer = 'Ugo', lines = 2 } = {}): OrderCreate => ({
  id: crypto.randomUUID(),
  type: 'order.create',
  author: 'cashier',
  device: 'd0000000-0000-4000-8000-00000000000a',
  at: Date.now(),
  data: {
    evening_id: 'e0000000-0000-4000-8000-00000000000a',
    number,
    customer,
    lines: Array.from({ length: lines }, (_, index) => ({ product_id: 900 + index, name: `Panino con salsiccia ${index + 1}`, price_cents: 550, quantity: 1 })),
  },
})
