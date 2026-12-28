import { readonly, shallowRef, type Ref } from 'vue'
import type { Api, ApiResult } from './api'
import { parsePrice } from './money'

export type Product = { id: number; name: string; priceCents: number; active: boolean }
export type Category = { id: number; name: string; active: boolean; products: Product[] }

/** What the admin types. The price stays as text until it is saved. */
export type CategoryForm = { name: string; active: boolean }
export type ProductForm = { categoryId: number; name: string; price: string; active: boolean }

/** The item as it was when the admin started editing it: only the differences are sent. */
export type CategoryOriginal = Omit<Category, 'products'>
export type ProductOriginal = Product & { categoryId: number }

/** Why a save failed, in Italian: next to each field, or as a whole. */
export type Refusal = { fields: Partial<Record<'name' | 'price' | 'category', string>>; message: string | null }

/** An Italian message telling the user what to do, or null when all went well. */
type Problem = string | null

export type PriceList = {
  /** Null until the first successful load. */
  categories: Readonly<Ref<readonly Category[] | null>>
  load: () => Promise<Problem>
  saveCategory: (form: CategoryForm, original: CategoryOriginal | null) => Promise<Refusal | null>
  saveProduct: (form: ProductForm, original: ProductOriginal | null) => Promise<Refusal | null>
  moveCategory: (id: number, step: -1 | 1) => Promise<Problem>
  moveProduct: (id: number, step: -1 | 1) => Promise<Problem>
}

const SERVER_PROBLEM = 'Il server ha avuto un problema.'
const SESSION_OVER = 'La sessione è scaduta.'

/** The admin's price list. It lives on the server: nothing is kept on the device. */
export function createPriceList(api: Api, checkSession: () => Promise<void>): PriceList {
  const categories = shallowRef<Category[] | null>(null)
  /** The last list received, to go back to when a move fails. */
  let saved: Category[] | null = null
  /** Orders already on screen and not yet sent: only the latest of each list matters. */
  const orders = new Map<string, number[]>()

  // One request at a time: every answer holds the whole list, and an older one must not replace a newer one.
  let lastTurn: Promise<unknown> = Promise.resolve()
  const inTurn = <T>(task: () => Promise<T>): Promise<T> => {
    const turn = lastTurn.then(task)
    lastTurn = turn.catch(() => {})
    return turn
  }

  /** Shows the list in the answer, if there is one. */
  const request = async (...args: Parameters<Api>) => {
    const result = await api(...args).catch(() => null)
    const received = result?.status === 200 ? readPriceList(result.data) : null
    if (received) {
      saved = received
      if (orders.size === 0) categories.value = received
    }
    if (result?.status === 401 || result?.status === 403) void checkSession()
    return { ok: received !== null, result }
  }
  const refresh = () => request('GET', '/api/admin/price-list')

  const save = (path: string, id: number | undefined, fields: Record<string, unknown>) =>
    inTurn(async () => {
      if (Object.keys(fields).length === 0) return null
      const { ok, result } = id ? await request('PATCH', `${path}/${id}`, fields) : await request('POST', path, fields)
      if (ok) return null
      // Another device may have changed the list, or an earlier save may have succeeded without an answer.
      if (result?.status === 422 || result?.status === 404) await refresh()
      return explainSave(result)
    })

  const move = <T extends { id: number }>(
    path: string,
    items: readonly T[],
    id: number,
    step: -1 | 1,
    show: (items: T[]) => void,
  ): Promise<Problem> => {
    const from = items.findIndex((item) => item.id === id)
    const moved = items[from]
    if (!moved || !items[from + step]) return Promise.resolve(null)
    const reordered = items.toSpliced(from, 1).toSpliced(from + step, 0, moved)
    show(reordered)
    orders.set(path, reordered.map((item) => item.id))

    return inTurn(async () => {
      const ids = orders.get(path)
      // An earlier turn has already sent this move, or failed and put everything back.
      if (!ids) return null
      orders.delete(path)
      const { ok, result } = await request('PUT', path, { ids })
      if (ok) return null
      orders.clear()
      categories.value = saved
      if (result?.status === 409) await refresh()
      return explainMove(result)
    })
  }

  return {
    categories: readonly(categories) as PriceList['categories'],

    load: () =>
      inTurn(async () => {
        const { ok, result } = await refresh()
        return ok ? null : explainLoad(result)
      }),

    async saveCategory(form, original) {
      const name = form.name.trim()
      if (!name) return { fields: { name: 'Scrivi il nome.' }, message: null }
      const fields = { name, active: form.active }
      return save('/api/admin/categories', original?.id, original ? changes(fields, original) : fields)
    },

    async saveProduct(form, original) {
      const name = form.name.trim()
      const price = parsePrice(form.price)
      if (!name || 'problem' in price) {
        return {
          fields: { ...(!name && { name: 'Scrivi il nome.' }), ...('problem' in price && { price: price.problem }) },
          message: null,
        }
      }
      const fields = { category_id: form.categoryId, name, price_cents: price.cents, active: form.active }
      const before = original && {
        category_id: original.categoryId,
        name: original.name,
        price_cents: original.priceCents,
        active: original.active,
      }
      return save('/api/admin/products', original?.id, before ? changes(fields, before) : fields)
    },

    moveCategory: (id, step) =>
      move('/api/admin/categories/order', categories.value ?? [], id, step, (items) => (categories.value = items)),

    async moveProduct(id, step) {
      const all = categories.value ?? []
      const category = all.find(({ products }) => products.some((product) => product.id === id))
      if (!category) return null
      return move(`/api/admin/categories/${category.id}/products/order`, category.products, id, step, (products) => {
        categories.value = all.map((other) => (other === category ? { ...category, products } : other))
      })
    },
  }
}

/** Sending only these leaves alone the fields that another device may have changed meanwhile. */
function changes<T extends Record<string, unknown>>(fields: T, before: T): Partial<T> {
  return Object.fromEntries(Object.entries(fields).filter(([key, value]) => value !== before[key])) as Partial<T>
}

function explainLoad(result: ApiResult | null): string {
  if (!result) {
    return 'Il server non risponde. Il listino si può vedere e modificare solo con la rete: controlla la connessione e riprova.'
  }
  if (result.status === 401 || result.status === 403) return `${SESSION_OVER} Accedi di nuovo.`
  return `${SERVER_PROBLEM} Riprova tra poco.`
}

function explainSave(result: ApiResult | null): Refusal {
  const whole = (message: string): Refusal => ({ fields: {}, message })
  if (!result) {
    return whole('Il server non risponde. Quello che hai scritto resta qui: controlla la connessione e tocca di nuovo «Salva».')
  }
  if (result.status === 401 || result.status === 403) {
    return whole(`${SESSION_OVER} Accedi di nuovo: quello che hai scritto resta qui.`)
  }
  if (result.status === 422) {
    const errors = (result.data as { errors?: Record<string, string[]> } | null)?.errors ?? {}
    const fields: Refusal['fields'] = {}
    if (errors.name) fields.name = errors.name[0]
    if (errors.price_cents) fields.price = errors.price_cents[0]
    if (errors.category_id) fields.category = errors.category_id[0]
    if (Object.keys(fields).length > 0) return { fields, message: null }
  }
  return whole(`${SERVER_PROBLEM} Quello che hai scritto resta qui: riprova tra poco.`)
}

function explainMove(result: ApiResult | null): string {
  if (!result) return "Il server non risponde: l'ordine non è cambiato. Controlla la connessione e riprova."
  if (result.status === 409) return 'Il listino è cambiato da un altro dispositivo. Ora vedi quello aggiornato: riprova.'
  if (result.status === 401 || result.status === 403) return `${SESSION_OVER} Accedi di nuovo.`
  return `${SERVER_PROBLEM} L'ordine non è cambiato: riprova tra poco.`
}

/** Null when the answer is not a price list, for example the login page of a hotspot. */
function readPriceList(data: unknown): Category[] | null {
  const categories = (data as { categories?: unknown } | null)?.categories
  if (!Array.isArray(categories)) return null
  try {
    return categories.map((category) => ({
      ...readItem(category),
      products: (category.products as Record<string, unknown>[]).map((product) => {
        const priceCents = product.price_cents
        if (!Number.isSafeInteger(priceCents)) throw new TypeError('Not a price in cents')
        return { ...readItem(product), priceCents: priceCents as number }
      }),
    }))
  } catch {
    return null
  }
}

function readItem({ id, name, active }: Record<string, unknown>) {
  if (typeof id !== 'number' || typeof name !== 'string' || typeof active !== 'boolean') throw new TypeError('Not an item')
  return { id, name, active }
}
