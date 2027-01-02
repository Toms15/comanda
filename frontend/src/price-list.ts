import { readonly, shallowRef, type Ref } from 'vue'
import type { Api, ApiResult } from './api'
import { followContact, type Contact } from './contact'
import { formatDifference } from './counting'
import { parsePrice } from './money'
import { readAwaited, type Awaited } from './seat'
import { MAX_COUNTED, PRODUCT_STATUSES, type ProductStatus } from './operations'

export type Product = {
  id: number
  name: string
  priceCents: number
  active: boolean
  /** Null when unlimited. */
  initialQuantity: number | null
  lowStockThreshold: number
  /** The sum of the movements, on the server, when the list was loaded. */
  stock: number
  /** In all the evenings, also while it was unlimited. */
  sold: number
  /** By the operator, less the corrections. As above, in all the evenings. */
  loaded: number
  /** What the counts have added, or taken away. As above. */
  adjusted: number
  /** The sequence of the last count, or 0. */
  lastAdjustment: number
  /** In the orders still open: out of the stock, and maybe still there. */
  undelivered: number
  status: ProductStatus
}
export type Category = { id: number; name: string; active: boolean; products: Product[] }

/** What the admin types. Price and quantities stay as text until they are saved. */
export type CategoryForm = { name: string; active: boolean }
export type ProductForm = {
  categoryId: number
  name: string
  price: string
  active: boolean
  /** When it is off the two quantities do not count. */
  limited: boolean
  initial: string
  threshold: string
}

/** The item as it was when the admin started editing it: only the differences are sent. */
export type CategoryOriginal = Omit<Category, 'products'>
export type ProductOriginal = Product & { categoryId: number }

type Fields = Record<string, unknown>

/**
 * What a form has sent without getting an answer, so the server may or may not hold it.
 * Kept with the form, empty at first, and passed to every save of that form.
 */
export type Attempt = {
  sent?: Fields
  /** For a new item, the ids already in the list before sending it: none of them can be the new one. */
  known?: number[]
}

/** Why a save failed, in Italian: next to each field, or as a whole. */
export type Refusal = { fields: Partial<Record<'name' | 'price' | 'category' | 'initial' | 'threshold', string>>; message: string | null }

/** What the admin has to know before counting, when the list was last received. */
export type Stand = { eveningOpen: boolean; cashier: Contact; operator: Contact; awaited: readonly Awaited[] }

/** Why a count is not registered. `unsure`: the server did not answer, so it may be. */
export type CountProblem = { message: string; unsure: boolean }

/** An Italian message telling the user what to do, or null when all went well. */
type Problem = string | null

export type PriceList = {
  /** Null until the first successful load. */
  categories: Readonly<Ref<readonly Category[] | null>>
  /** True after a change with no answer, until the list is loaded again: what is on screen may be old. */
  uncertain: Readonly<Ref<boolean>>
  /** When the list was last received. The stock on screen is that of then. */
  receivedAt: Readonly<Ref<number | null>>
  stand: Readonly<Ref<Stand>>
  load: () => Promise<Problem>
  saveCategory: (form: CategoryForm, original: CategoryOriginal | null, attempt?: Attempt) => Promise<Refusal | null>
  saveProduct: (form: ProductForm, original: ProductOriginal | null, attempt?: Attempt) => Promise<Refusal | null>
  /**
   * Registers the difference with the stock this product has on the screen. Sent again after a lost answer, it counts once.
   * Answers with the stock the server has now, which may be another if something has arrived since.
   */
  countStock: (product: Pick<Product, 'id' | 'stock' | 'lastAdjustment'>, counted: number) => Promise<{ stock: number } | CountProblem>
  /** Nobody waits any more for a device that was replaced. What it sends is accepted all the same. */
  stopWaiting: (id: number) => Promise<Problem>
  moveCategory: (id: number, step: -1 | 1) => Promise<Problem>
  moveProduct: (id: number, step: -1 | 1) => Promise<Problem>
}

const UNREACHABLE = 'Il server non risponde.'
const SERVER_PROBLEM = 'Il server ha avuto un problema.'
const SESSION_OVER = 'La sessione è scaduta.'

/** The admin's price list. It lives on the server: nothing is kept on the device. */
export function createPriceList(api: Api, checkSession: () => Promise<unknown>): PriceList {
  const categories = shallowRef<Category[] | null>(null)
  const uncertain = shallowRef(false)
  const receivedAt = shallowRef<number | null>(null)
  const stand = shallowRef<Stand>({ eveningOpen: true, cashier: { state: 'unknown' }, operator: { state: 'unknown' }, awaited: [] })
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
  const request = async (...[method, ...args]: Parameters<Api>) => {
    const result = await api(method, ...args).catch(() => null)
    const received = result?.status === 200 ? readPriceList(result.data) : null
    if (received) {
      saved = received
      uncertain.value = false
      receivedAt.value = Date.now()
      stand.value = readStand(result!.data, receivedAt.value)
      if (orders.size === 0) categories.value = received
    }
    if (result?.status === 401 || result?.status === 403) void checkSession()
    const ok = received !== null
    // Only a 4xx says that nothing was changed.
    const unanswered = !ok && method !== 'GET' && !(result && result.status >= 400 && result.status < 500)
    if (unanswered) uncertain.value = true
    return { ok, result, unanswered }
  }
  const refresh = () => request('GET', '/api/admin/price-list')

  const save = (
    path: string,
    fields: Fields,
    original: (Fields & { id: number }) | null,
    attempt: Attempt,
    listed: () => (Fields & { id: number; name: string })[],
  ) =>
    inTurn(async () => {
      if (!original && attempt.sent) {
        const { ok, result } = await refresh()
        if (!ok) return explainSave(result)
        const { sent, known } = attempt
        attempt.sent = undefined
        const found = listed().find(({ id, name }) => name === sent.name && !known?.includes(id))
        if (found) {
          // Either that save had worked or another admin has just added the same: no way to tell, so it is never changed.
          if (Object.keys(fields).every((key) => found[key] === fields[key])) return null
          return { fields: { name: explainFound(found.name) }, message: null }
        }
      }

      const sent = attempt.sent ?? {}
      const known = listed().map(({ id }) => id)
      // Only the differences, to leave alone what another device may have changed meanwhile. What was sent without an
      // answer goes again even if it is back to the original value: the server may hold the other one.
      const changes = original
        ? Object.fromEntries(Object.entries(fields).filter(([key, value]) => value !== original[key] || key in sent))
        : fields
      if (Object.keys(changes).length === 0) return null
      const { ok, result, unanswered } = original
        ? await request('PATCH', `${path}/${original.id}`, changes)
        : await request('POST', path, changes)
      if (ok) return null
      if (unanswered) Object.assign(attempt, { sent: { ...sent, ...changes }, known })
      // Another device may have changed the list.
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
    uncertain: readonly(uncertain),
    receivedAt: readonly(receivedAt),
    stand: readonly(stand),

    load: () =>
      inTurn(async () => {
        const { ok, result } = await refresh()
        return ok ? null : explainLoad(result)
      }),

    async saveCategory(form, original, attempt = {}) {
      const name = form.name.trim()
      if (!name) return { fields: { name: 'Scrivi il nome.' }, message: null }
      const fields = { name, active: form.active }
      return save('/api/admin/categories', fields, original, attempt, () =>
        (saved ?? []).map((category) => ({ id: category.id, name: category.name, active: category.active })),
      )
    },

    async saveProduct(form, original, attempt = {}) {
      const name = form.name.trim()
      const price = parsePrice(form.price)
      const initial = form.limited ? parseQuantity(form.initial, INITIAL_WORDING) : { quantity: null }
      // Left as it is when it does not count.
      const threshold = form.limited ? parseQuantity(form.threshold, THRESHOLD_WORDING) : null
      if (!name || 'problem' in price || 'problem' in initial || (threshold && 'problem' in threshold)) {
        return {
          fields: {
            ...(!name && { name: 'Scrivi il nome.' }),
            ...('problem' in price && { price: price.problem }),
            ...('problem' in initial && { initial: initial.problem }),
            ...(threshold && 'problem' in threshold && { threshold: threshold.problem }),
          },
          message: null,
        }
      }
      const fields = {
        category_id: form.categoryId,
        name,
        price_cents: price.cents,
        active: form.active,
        initial_quantity: initial.quantity,
        ...(threshold && { low_stock_threshold: threshold.quantity }),
      }
      return save('/api/admin/products', fields, original && productFields(original), attempt, () =>
        (saved ?? []).flatMap(({ id, products }) => products.map((product) => productFields({ ...product, categoryId: id }))),
      )
    },

    countStock: ({ id, stock, lastAdjustment }, counted) =>
      inTurn(async () => {
        const { ok, result, unanswered } = await request('POST', `/api/admin/products/${id}/count`, { counted, stock, sequence: lastAdjustment + 1 })
        const now = saved?.flatMap(({ products }) => products).find((product) => product.id === id)
        if (ok && now) return { stock: now.stock }
        // Something has changed: the new list says what.
        if (result?.status === 409 || result?.status === 404) await refresh()
        return { message: explainCount(result), unsure: unanswered }
      }),

    stopWaiting: (id) =>
      inTurn(async () => {
        const { ok, result } = await request('POST', `/api/admin/awaited/${id}/dismiss`)
        return ok ? null : explainLoad(result)
      }),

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

/** A product as the server names its fields. */
function productFields({ id, categoryId, name, priceCents, active, initialQuantity, lowStockThreshold }: ProductOriginal) {
  return {
    id,
    category_id: categoryId,
    name,
    price_cents: priceCents,
    active,
    initial_quantity: initialQuantity,
    low_stock_threshold: lowStockThreshold,
  }
}

const MAX_QUANTITY = MAX_COUNTED
const INITIAL_WORDING = { missing: 'Scrivi quanti pezzi ci sono, per esempio 30.', example: 30, tooHigh: 'La quantità massima' }
const THRESHOLD_WORDING = { missing: 'Scrivi la soglia, oppure 0 per non avere avvisi.', example: 5, tooHigh: 'La soglia massima' }

/** Reads a number of items, or explains in Italian what to do. */
function parseQuantity(text: string, { missing, example, tooHigh }: typeof INITIAL_WORDING): { quantity: number } | { problem: string } {
  const typed = text.trim()
  if (!typed) return { problem: missing }
  if (!/^[0-9]+$/.test(typed)) return { problem: `Scrivi solo cifre, per esempio ${example}.` }
  const quantity = Number(typed)
  return quantity > MAX_QUANTITY ? { problem: `${tooHigh} è ${MAX_QUANTITY}.` } : { quantity }
}

/**
 * What the stock becomes with the initial quantity being typed, and what to type if those are instead the pieces left: during
 * an evening that is what one counts. Null when there is nothing to tell: nothing sold, loaded or counted yet, or a quantity that is not valid.
 */
export function explainStock(initial: string, product: Product | null): string | null {
  const typed = parseQuantity(initial, INITIAL_WORDING)
  if (!product || (product.sold === 0 && product.loaded === 0 && product.adjusted === 0) || 'problem' in typed) return null
  const { quantity } = typed
  const left = product.stock + quantity - (product.initialQuantity ?? 0)
  const { sold, loaded, adjusted } = product
  const done = [
    sold !== 0 && (sold === 1 ? 'venduto 1' : `venduti ${sold}`),
    loaded !== 0 && (loaded === 1 ? 'caricato 1' : `caricati ${loaded}`),
    adjusted !== 0 && `${Math.abs(adjusted) === 1 ? 'rettificato' : 'rettificati'} ${formatDifference(adjusted)}`,
  ].filter((text) => text !== false)
  const outcome = `Già ${[done.slice(0, -1).join(', '), done.at(-1)].filter(Boolean).join(' e ')}, in tutte le serate: ${countLeft(left)}.`
  if (quantity === product.initialQuantity || quantity === left) return outcome
  const counted = quantity === 1 ? 'il pezzo rimasto è 1' : quantity === 0 ? 'non è rimasto nulla' : `i pezzi rimasti sono ${quantity}`
  const right = 2 * quantity - left
  // More have been loaded than there can have been.
  return `${outcome} Se invece ${counted}, ${right < 0 ? "fai correggere un carico all'operatore" : `scrivi ${right}`}.`
}

function countLeft(left: number): string {
  if (left === 0) return 'non ne resta nessuno'
  if (left < 0) return left === -1 ? 'ne manca 1' : `ne mancano ${-left}`
  return left === 1 ? 'ne resta 1' : `ne restano ${left}`
}

function explainLoad(result: ApiResult | null): string {
  if (!result) {
    return `${UNREACHABLE} Il listino si può vedere e modificare solo con la rete: controlla la connessione e riprova.`
  }
  if (result.status === 401 || result.status === 403) return `${SESSION_OVER} Accedi di nuovo.`
  return `${SERVER_PROBLEM} Riprova tra poco.`
}

function explainSave(result: ApiResult | null): Refusal {
  const whole = (message: string): Refusal => ({ fields: {}, message })
  if (!result) {
    return whole(`${UNREACHABLE} Quello che hai scritto resta qui: controlla la connessione e tocca di nuovo «Salva».`)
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
    if (errors.initial_quantity) fields.initial = errors.initial_quantity[0]
    if (errors.low_stock_threshold) fields.threshold = errors.low_stock_threshold[0]
    if (Object.keys(fields).length > 0) return { fields, message: null }
  }
  return whole(`${SERVER_PROBLEM} Quello che hai scritto resta qui: riprova tra poco.`)
}

function explainCount(result: ApiResult | null): string {
  if (result?.status === 409) return 'Non registrato: la situazione è cambiata nel frattempo. Controlla e conferma di nuovo.'
  if (result?.status === 401 || result?.status === 403) return `${SESSION_OVER} Il conteggio non è registrato: accedi di nuovo.`
  if (result && result.status < 500 && result.status >= 400) return `Non registrato. ${SERVER_PROBLEM} Riprova tra poco.`
  return `${result ? SERVER_PROBLEM : UNREACHABLE} Non sappiamo se il conteggio è registrato: controlla la connessione e tocca di nuovo «Registra», non conta due volte.`
}

function explainFound(name: string): string {
  return `«${name}» è già nel listino, forse dal tentativo precedente. Annulla e modifica quello, o salva di nuovo per creare anche questo.`
}

function explainMove(result: ApiResult | null): string {
  if (result?.status === 409) return 'Il listino è cambiato da un altro dispositivo. Ora vedi quello aggiornato: riprova.'
  if (result?.status === 401 || result?.status === 403) return `${SESSION_OVER} Accedi di nuovo.`
  return `${result ? SERVER_PROBLEM : UNREACHABLE} Non sappiamo se il nuovo ordine è stato salvato.`
}

/** Without an answer about the evenings nobody can say that they are closed. */
function readStand(data: unknown, at: number): Stand {
  const { evening_open: eveningOpen, cashier_seen_ago: cashier, operator_seen_ago: operator } = data as Record<string, unknown>
  const contact = (ago: unknown) => followContact({ state: 'unknown' }, ago === null || Number.isSafeInteger(ago) ? (ago as number | null) : undefined, at)
  return { eveningOpen: eveningOpen !== false, cashier: contact(cashier), operator: contact(operator), awaited: readAwaited(data, at) }
}

/** Null when the answer is not a price list, for example the login page of a hotspot. */
function readPriceList(data: unknown): Category[] | null {
  const categories = (data as { categories?: unknown } | null)?.categories
  if (!Array.isArray(categories)) return null
  try {
    return categories.map((category) => ({
      ...readItem(category),
      products: (category.products as Record<string, unknown>[]).map((product) => {
        const { price_cents: priceCents, initial_quantity: initialQuantity, low_stock_threshold: lowStockThreshold, stock, sold, loaded, adjusted, last_adjustment: lastAdjustment, undelivered, status } = product
        return {
          ...readItem(product),
          priceCents: readInteger(priceCents),
          initialQuantity: initialQuantity === null ? null : readInteger(initialQuantity),
          lowStockThreshold: readInteger(lowStockThreshold),
          stock: readInteger(stock),
          sold: readInteger(sold),
          loaded: readInteger(loaded),
          adjusted: readInteger(adjusted),
          lastAdjustment: readInteger(lastAdjustment),
          undelivered: readInteger(undelivered),
          status: readStatus(status),
        }
      }),
    }))
  } catch {
    return null
  }
}

function readInteger(value: unknown): number {
  if (!Number.isSafeInteger(value)) throw new TypeError('Not a whole number')
  return value as number
}

function readStatus(value: unknown): ProductStatus {
  const status = PRODUCT_STATUSES.find((known) => known === value)
  if (!status) throw new TypeError('Not a product status')
  return status
}

function readItem({ id, name, active }: Record<string, unknown>) {
  if (typeof id !== 'number' || typeof name !== 'string' || typeof active !== 'boolean') throw new TypeError('Not an item')
  return { id, name, active }
}
