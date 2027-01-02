import { describe, expect, test, vi } from 'vitest'
import { createApi, type ApiResult } from './api'
import { createPriceList, explainStock } from './price-list'

type Request = { method: string; path: string; body: unknown }
type Reply = Partial<ApiResult> | 'offline'

const unlimited = { initial_quantity: null as number | null, low_stock_threshold: 0, stock: 0, sold: 0, loaded: 0, adjusted: 0, last_adjustment: 0, undelivered: 0, status: 'available' }
const product = (id: number, name: string, price_cents = 100, stock = unlimited) => ({ id, name, price_cents, active: true, ...stock })
const category = (id: number, name: string, products: unknown[] = []) => ({ id, name, active: true, products })
const list = (...categories: unknown[]): Reply => ({ status: 200, data: { categories } })

const drinks = list(category(1, 'Bibite', [product(1, 'Acqua'), product(2, 'Birra', 450), product(3, 'Cola', 300)]))

/** Opens the price list against a scripted server, which gives its replies in order. The first one loads the list. */
async function openPriceList(...replies: (Reply | Promise<Reply>)[]) {
  const requests: Request[] = []
  let denials = 0
  const priceList = createPriceList(
    async (method, path, body) => {
      requests.push({ method, path, body })
      const reply = await replies.shift()
      if (!reply) throw new Error(`Unexpected request to ${path}`)
      if (reply === 'offline') throw new TypeError('Failed to fetch')
      return { status: 200, data: null, retryAfter: null, ...reply }
    },
    async () => void denials++,
  )
  const problem = await priceList.load()
  requests.length = 0
  return {
    ...priceList,
    problem,
    requests,
    denials: () => denials,
    products: () => priceList.categories.value?.[0]?.products.map(({ name }) => name),
  }
}

const water = { id: 1, categoryId: 1, name: 'Acqua', priceCents: 100, active: true, initialQuantity: null, lowStockThreshold: 0, stock: 0, sold: 0, loaded: 0, adjusted: 0, lastAdjustment: 0, undelivered: 0, status: 'available' as const }
const noStock = { limited: false, initial: '', threshold: '' }
const waterForm = { categoryId: 1, name: 'Acqua', price: '1,00', active: true, ...noStock }

describe('opening', () => {
  test('tells when the list was last received, also after a failure', async () => {
    vi.useFakeTimers({ now: 1000 })
    const priceList = await openPriceList(drinks, 'offline', { status: 500 }, drinks)
    vi.setSystemTime(2000)
    await priceList.load()
    await priceList.load()
    expect(priceList.receivedAt.value).toBe(1000)
    await priceList.load()
    expect(priceList.receivedAt.value).toBe(2000)
    vi.useRealTimers()
  })

  test('shows categories and products in the order of the server', async () => {
    const priceList = await openPriceList(drinks)

    expect(priceList.problem).toBeNull()
    expect(priceList.categories.value).toMatchObject([
      { id: 1, name: 'Bibite', active: true, products: [{ id: 1, name: 'Acqua', priceCents: 100, active: true }, {}, {}] },
    ])
  })

  test.each<[string, Reply, string]>([
    ['no network', 'offline', 'Il server non risponde. Il listino si può vedere e modificare solo con la rete: controlla la connessione e riprova.'],
    ['a server error', { status: 500 }, 'Il server ha avuto un problema. Riprova tra poco.'],
    ['a hotspot page', { status: 200, data: null }, 'Il server ha avuto un problema. Riprova tra poco.'],
    ['a price that is not in whole cents', list(category(1, 'Bibite', [product(1, 'Acqua', 1.5)])), 'Il server ha avuto un problema. Riprova tra poco.'],
  ])('with %s says what to do', async (_case, reply, message) => {
    const priceList = await openPriceList(reply)

    expect(priceList.problem).toBe(message)
    expect(priceList.categories.value).toBeNull()
  })
})

describe('saving', () => {
  test('a new product is sent with its price in cents, and the new list is shown', async () => {
    const priceList = await openPriceList(drinks, list(category(1, 'Bibite', [product(4, 'Tè')])))

    expect(await priceList.saveProduct({ categoryId: 1, name: ' Tè ', price: '2,50', active: true, ...noStock }, null)).toBeNull()

    expect(priceList.requests).toEqual([
      { method: 'POST', path: '/api/admin/products', body: { category_id: 1, name: 'Tè', price_cents: 250, active: true, initial_quantity: null } },
    ])
    expect(priceList.products()).toEqual(['Tè'])
  })

  test('an edit sends only what the admin has changed', async () => {
    const priceList = await openPriceList(drinks, drinks, drinks)

    await priceList.saveProduct({ ...waterForm, price: '1,50' }, water)
    await priceList.saveCategory({ name: 'Bibite', active: false }, { id: 1, name: 'Bibite', active: true })

    expect(priceList.requests).toEqual([
      { method: 'PATCH', path: '/api/admin/products/1', body: { price_cents: 150 } },
      { method: 'PATCH', path: '/api/admin/categories/1', body: { active: false } },
    ])
  })

  test('without changes nothing is sent', async () => {
    const priceList = await openPriceList(drinks)

    expect(await priceList.saveProduct({ ...waterForm, price: '1' }, water)).toBeNull()
    expect(priceList.requests).toEqual([])
  })

  test('unclear fields are explained together, without asking the server', async () => {
    const priceList = await openPriceList(drinks)

    expect(await priceList.saveProduct({ ...waterForm, name: '  ', price: '3,505' }, null)).toEqual({
      fields: { name: 'Scrivi il nome.', price: 'Scrivi al massimo due cifre dopo la virgola, per esempio 3,50.' },
      message: null,
    })
    expect(await priceList.saveCategory({ name: '', active: true }, null)).toEqual({
      fields: { name: 'Scrivi il nome.' },
      message: null,
    })
    expect(priceList.requests).toEqual([])
  })

  test('a refusal of the server goes next to its field, and the list is refreshed', async () => {
    const refusal = { status: 422, data: { errors: { name: ['Esiste già.'], category_id: ['Scegli.'], price_cents: ['Troppo.'] } } }
    const priceList = await openPriceList(drinks, refusal, list(category(1, 'Bibite', [product(9, 'Altro')])))

    expect(await priceList.saveProduct(waterForm, null)).toEqual({
      fields: { name: 'Esiste già.', category: 'Scegli.', price: 'Troppo.' },
      message: null,
    })
    expect(priceList.products()).toEqual(['Altro'])
  })

  test.each<[string, Reply, string]>([
    ['no network', 'offline', 'Il server non risponde. Quello che hai scritto resta qui: controlla la connessione e tocca di nuovo «Salva».'],
    ['a server error', { status: 500 }, 'Il server ha avuto un problema. Quello che hai scritto resta qui: riprova tra poco.'],
    ['a hotspot page', { status: 200 }, 'Il server ha avuto un problema. Quello che hai scritto resta qui: riprova tra poco.'],
  ])('with %s says what to do and keeps the list', async (_case, reply, message) => {
    const priceList = await openPriceList(drinks, reply)

    expect(await priceList.saveProduct(waterForm, null)).toEqual({ fields: {}, message })
    expect(priceList.products()).toEqual(['Acqua', 'Birra', 'Cola'])
  })

  test.each([401, 403])('after a %i the session is checked', async (status) => {
    const priceList = await openPriceList(drinks, { status })

    expect((await priceList.saveProduct(waterForm, null))?.message).toContain('Accedi di nuovo')
    expect(priceList.denials()).toBe(1)
  })
})

describe('the quantity of a product', () => {
  const counted = { id: 1, categoryId: 1, name: 'Acqua', priceCents: 100, active: true, initialQuantity: 30, lowStockThreshold: 5, stock: 20, sold: 10, loaded: 0, adjusted: 0, lastAdjustment: 0, undelivered: 0, status: 'available' as const }
  const countedForm = { ...waterForm, limited: true, initial: '30', threshold: '5' }
  const bodyOf = async (form: typeof waterForm, original: Parameters<ReturnType<typeof createPriceList>['saveProduct']>[1]) => {
    const priceList = await openPriceList(drinks, drinks)
    expect(await priceList.saveProduct(form, original)).toBeNull()
    return priceList.requests[0]?.body
  }

  test('is sent when the admin gives one, and only what changes', async () => {
    expect(await bodyOf(countedForm, null)).toMatchObject({ initial_quantity: 30, low_stock_threshold: 5 })
    expect(await bodyOf(countedForm, water)).toEqual({ initial_quantity: 30, low_stock_threshold: 5 })
    expect(await bodyOf({ ...countedForm, initial: ' 40 ' }, counted)).toEqual({ initial_quantity: 40 })
    expect(await bodyOf({ ...countedForm, threshold: '0' }, counted)).toEqual({ low_stock_threshold: 0 })
    expect(await bodyOf(countedForm, counted)).toBeUndefined()
  })

  test('is taken away when the product goes back to unlimited, whatever is left in the fields', async () => {
    expect(await bodyOf({ ...countedForm, limited: false, threshold: 'boh' }, counted)).toEqual({ initial_quantity: null })
  })

  test.each([
    ['', '', 'Scrivi quanti pezzi ci sono, per esempio 30.', 'Scrivi la soglia, oppure 0 per non avere avvisi.'],
    ['-1', '1,5', 'Scrivi solo cifre, per esempio 30.', 'Scrivi solo cifre, per esempio 5.'],
    ['100000', '1000000', 'La quantità massima è 99999.', 'La soglia massima è 99999.'],
  ])('«%s» and «%s» are explained without asking the server', async (initial, threshold, first, second) => {
    const priceList = await openPriceList(drinks)
    expect(await priceList.saveProduct({ ...countedForm, initial, threshold }, null)).toEqual({
      fields: { initial: first, threshold: second }, message: null,
    })
    expect(priceList.requests).toEqual([])
  })

  test('a refusal of the server goes next to its field', async () => {
    const refusal = { status: 422, data: { errors: { initial_quantity: ['Quantità.'], low_stock_threshold: ['Soglia.'] } } }
    const priceList = await openPriceList(drinks, refusal, drinks)
    expect((await priceList.saveProduct(countedForm, null))?.fields).toEqual({ initial: 'Quantità.', threshold: 'Soglia.' })
  })

  test('after a lost answer the same product is recognised with its quantity, and never created again', async () => {
    const stock = { initial_quantity: 30, low_stock_threshold: 5, stock: 28, sold: 2, loaded: 0, adjusted: 0, last_adjustment: 0, undelivered: 0, status: 'available' }
    const created = list(category(1, 'Bibite', [product(4, 'Tè', 250, stock)]))
    const form = { ...countedForm, name: 'Tè', price: '2,50' }
    for (const [again, outcome] of [[form, undefined], [{ ...form, initial: '40' }, expect.stringContaining('è già nel listino')]] as const) {
      const priceList = await openPriceList(drinks, 'offline', created)
      const attempt = {}
      await priceList.saveProduct(form, null, attempt)
      expect((await priceList.saveProduct(again, null, attempt))?.fields.name).toEqual(outcome)
      expect(priceList.requests.map(({ method }) => method)).toEqual(['POST', 'GET'])
    }
  })

  test('after a lost answer going back to unlimited is sent', async () => {
    const priceList = await openPriceList(drinks, 'offline', drinks)
    const attempt = {}
    await priceList.saveProduct(countedForm, water, attempt)
    await priceList.saveProduct(waterForm, water, attempt)
    expect(priceList.requests.at(-1)?.body).toEqual({ initial_quantity: null })
  })

  test('the admin reads what the stock becomes, and what to type if those are the pieces left', () => {
    expect(explainStock('40', counted)).toBe(
      'Già venduti 10, in tutte le serate: ne restano 30. Se invece i pezzi rimasti sono 40, scrivi 50.',
    )
    // As it is, there is nothing to correct.
    expect(explainStock('30', counted)).toBe('Già venduti 10, in tutte le serate: ne restano 20.')
    const unlimited = { ...counted, initialQuantity: null, stock: -10 }
    expect(explainStock('5', unlimited)).toBe(
      'Già venduti 10, in tutte le serate: ne mancano 5. Se invece i pezzi rimasti sono 5, scrivi 15.',
    )
    expect(explainStock('10', unlimited)).toContain('non ne resta nessuno. Se invece i pezzi rimasti sono 10, scrivi 20.')
    expect(explainStock('1', { ...unlimited, stock: -1, sold: 1 })).toBe(
      'Già venduto 1, in tutte le serate: non ne resta nessuno. Se invece il pezzo rimasto è 1, scrivi 2.',
    )
    expect(explainStock('30', { ...counted, stock: 30, sold: 0 })).toBeNull()
    expect(explainStock('x', counted)).toBeNull()
    expect(explainStock('30', null)).toBeNull()
  })

  test('the loads of the operator are told apart from what has been sold', () => {
    const loaded = { ...counted, stock: 35, loaded: 15 }
    expect(explainStock('40', loaded)).toBe(
      'Già venduti 10 e caricati 15, in tutte le serate: ne restano 45. Se invece i pezzi rimasti sono 40, scrivi 35.',
    )
    expect(explainStock('30', { ...loaded, stock: 31, sold: 0, loaded: 1 })).toBe('Già caricato 1, in tutte le serate: ne restano 31.')
    // Loaded and then all corrected.
    expect(explainStock('30', { ...counted, stock: 30, sold: 0, loaded: 0 })).toBeNull()
  })

  test('nobody is told to type a quantity below zero: then it is a load that is wrong', () => {
    const loaded = { ...counted, initialQuantity: null, stock: 20, sold: 10, loaded: 30 }
    expect(explainStock('5', loaded)).toBe(
      "Già venduti 10 e caricati 30, in tutte le serate: ne restano 25. Se invece i pezzi rimasti sono 5, fai correggere un carico all'operatore.",
    )
    expect(explainStock('10', loaded)).toContain('Se invece i pezzi rimasti sono 10, fai correggere')
    expect(explainStock('20', loaded)).toContain('Se invece i pezzi rimasti sono 20, scrivi 0.')
  })
})

describe('after a save with no answer', () => {
  const lost: [string, Reply][] = [
    ['no answer', 'offline'],
    ['a server error', { status: 500 }],
    ['a hotspot page', { status: 200 }],
  ]

  test.each(lost)('%s: going back to the old values sends them again', async (_case, reply) => {
    const priceList = await openPriceList(drinks, reply, reply, drinks)
    const attempt = {}

    await priceList.saveProduct({ ...waterForm, price: '1,50' }, water, attempt)
    expect(priceList.uncertain.value).toBe(true)
    await priceList.saveProduct({ ...waterForm, active: false }, water, attempt)
    expect(await priceList.saveProduct(waterForm, water, attempt)).toBeNull()

    expect(priceList.requests.map(({ body }) => body)).toEqual([
      { price_cents: 150 },
      { price_cents: 100, active: false },
      { price_cents: 100, active: true },
    ])
    expect(priceList.uncertain.value).toBe(false)
  })

  test('a category goes back to active too', async () => {
    const priceList = await openPriceList(drinks, 'offline', drinks)
    const original = { id: 1, name: 'Bibite', active: true }
    const attempt = {}

    await priceList.saveCategory({ name: 'Bibite', active: false }, original, attempt)
    await priceList.saveCategory({ name: 'Bibite', active: true }, original, attempt)

    expect(priceList.requests.at(-1)?.body).toEqual({ active: true })
  })

  const tea = { categoryId: 1, name: 'Tè', price: '2,50', active: true, ...noStock }
  const withTea = list(category(1, 'Bibite', [product(4, 'Tè', 250)]))

  test('a new product that had been created is not created again', async () => {
    const priceList = await openPriceList(drinks, 'offline', withTea)
    const attempt = {}

    await priceList.saveProduct(tea, null, attempt)
    expect(await priceList.saveProduct(tea, null, attempt)).toBeNull()

    expect(priceList.requests.map(({ method }) => method)).toEqual(['POST', 'GET'])
    expect(priceList.products()).toEqual(['Tè'])
  })

  test('a new product already in the list, then corrected, is never changed: it could be of another admin', async () => {
    const corrected = list(category(1, 'Bibite', [product(4, 'Tè', 250), product(5, 'Tè freddo', 250)]))
    const priceList = await openPriceList(drinks, 'offline', withTea, corrected)
    const attempt = {}

    await priceList.saveProduct(tea, null, attempt)
    const refusal = await priceList.saveProduct({ ...tea, name: 'Tè freddo' }, null, attempt)
    expect(refusal?.fields.name).toBe(
      '«Tè» è già nel listino, forse dal tentativo precedente. Annulla e modifica quello, o salva di nuovo per creare anche questo.',
    )
    expect(priceList.requests.map(({ method }) => method)).toEqual(['POST', 'GET'])

    // Asked again, knowing it: a second product.
    expect(await priceList.saveProduct({ ...tea, name: 'Tè freddo' }, null, attempt)).toBeNull()
    expect(priceList.requests.at(-1)).toMatchObject({ method: 'POST', body: { name: 'Tè freddo' } })
  })

  test('an item created meanwhile with the same name and another price is not taken for ours', async () => {
    const priceList = await openPriceList(drinks, 'offline', list(category(1, 'Bibite', [product(4, 'Tè', 300)])))
    const attempt = {}

    await priceList.saveProduct(tea, null, attempt)
    expect((await priceList.saveProduct(tea, null, attempt))?.fields.name).toContain('è già nel listino')
    expect(priceList.requests.map(({ method }) => method)).toEqual(['POST', 'GET'])
  })

  test('a product that was there before the first attempt is never touched nor taken for the new one', async () => {
    const duplicate = { status: 422, data: { errors: { name: ['Esiste già.'] } } }
    const priceList = await openPriceList(drinks, 'offline', drinks, duplicate, drinks, 'offline', drinks, drinks)
    const attempt = {}

    // The same as an existing one: the server refuses it, but the answer is lost.
    await priceList.saveProduct(waterForm, null, attempt)
    expect((await priceList.saveProduct(waterForm, null, attempt))?.fields.name).toBe('Esiste già.')

    await priceList.saveProduct(waterForm, null, attempt)
    expect(await priceList.saveProduct({ ...waterForm, name: 'Vino', price: '5' }, null, attempt)).toBeNull()

    expect(priceList.requests.map(({ method }) => method)).toEqual(['POST', 'GET', 'POST', 'GET', 'POST', 'GET', 'POST'])
    expect(priceList.requests.at(-1)?.body).toEqual({ category_id: 1, name: 'Vino', price_cents: 500, active: true, initial_quantity: null })
  })

  test('a category that was there before the first attempt is never touched', async () => {
    const priceList = await openPriceList(drinks, 'offline', drinks, drinks)
    const attempt = {}

    await priceList.saveCategory({ name: 'Bibite', active: true }, null, attempt)
    await priceList.saveCategory({ name: 'Birre', active: true }, null, attempt)

    expect(priceList.requests.at(-1)).toMatchObject({ method: 'POST', path: '/api/admin/categories', body: { name: 'Birre' } })
  })

  test('a new product that had not been created is sent again', async () => {
    const priceList = await openPriceList(drinks, 'offline', drinks, withTea)
    const attempt = {}

    await priceList.saveProduct(tea, null, attempt)
    expect(await priceList.saveProduct(tea, null, attempt)).toBeNull()

    expect(priceList.requests.map(({ method }) => method)).toEqual(['POST', 'GET', 'POST'])
  })

  test('nothing new is created until the list can be loaded', async () => {
    const priceList = await openPriceList(drinks, 'offline', 'offline')
    const attempt = {}

    await priceList.saveProduct(tea, null, attempt)
    expect((await priceList.saveProduct(tea, null, attempt))?.message).toContain('Il server non risponde')

    expect(priceList.requests.map(({ method }) => method)).toEqual(['POST', 'GET'])
  })

  test('a refusal leaves no doubt', async () => {
    const priceList = await openPriceList(drinks, { status: 401 })

    await priceList.saveProduct({ ...waterForm, price: '1,50' }, water)
    expect(priceList.uncertain.value).toBe(false)
  })

  test('a server that never answers gives control back', async () => {
    const silent: typeof fetch = (_input, init) =>
      new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal!.reason)))
    const priceList = createPriceList(createApi(silent, () => 'XSRF-TOKEN=token', 10), async () => {})

    expect((await priceList.saveProduct(waterForm, null))?.message).toContain('Il server non risponde')
  })
})

describe('one request at a time', () => {
  /** A reply that arrives only when told. */
  const held = (reply: Reply) => {
    let answer = () => {}
    const promise = new Promise<Reply>((resolve) => (answer = () => resolve(reply)))
    return { promise, answer: () => answer() }
  }
  const settled = () => new Promise((resolve) => setTimeout(resolve))

  test('a slow answer never replaces a newer list', async () => {
    const slow = held(drinks)
    const priceList = await openPriceList(drinks, slow.promise, list(category(1, 'Bibite', [product(4, 'Tè')])))

    const load = priceList.load()
    const save = priceList.saveProduct(waterForm, null)
    await settled()
    expect(priceList.requests.map(({ method }) => method)).toEqual(['GET'])

    slow.answer()
    await Promise.all([load, save])
    expect(priceList.products()).toEqual(['Tè'])
  })

  test('an answer that knows nothing of the latest move does not undo it on screen', async () => {
    const slow = held(drinks)
    const reordered = held(list(category(1, 'Bibite', [product(2, 'Birra'), product(1, 'Acqua'), product(3, 'Cola')])))
    const priceList = await openPriceList(drinks, slow.promise, reordered.promise)

    const load = priceList.load()
    const move = priceList.moveProduct(1, 1)
    slow.answer()
    await load
    expect(priceList.products()).toEqual(['Birra', 'Acqua', 'Cola'])

    reordered.answer()
    await move
    expect(priceList.products()).toEqual(['Birra', 'Acqua', 'Cola'])
  })
})

describe('ordering', () => {
  test('a move is shown at once, and several quick ones are all kept', async () => {
    const reordered = list(category(1, 'Bibite', [product(2, 'Birra'), product(3, 'Cola'), product(1, 'Acqua')]))
    const priceList = await openPriceList(drinks, reordered, reordered)

    const first = priceList.moveProduct(1, 1)
    expect(priceList.products()).toEqual(['Birra', 'Acqua', 'Cola'])
    const second = priceList.moveProduct(1, 1)
    expect(priceList.products()).toEqual(['Birra', 'Cola', 'Acqua'])

    expect(await Promise.all([first, second])).toEqual([null, null])
    expect(priceList.requests.at(-1)).toEqual({
      method: 'PUT', path: '/api/admin/categories/1/products/order', body: { ids: [2, 3, 1] },
    })
    expect(priceList.products()).toEqual(['Birra', 'Cola', 'Acqua'])
  })

  test('categories move too, and nothing goes past the ends', async () => {
    const priceList = await openPriceList(
      list(category(1, 'Bibite'), category(2, 'Panini')),
      list(category(2, 'Panini'), category(1, 'Bibite')),
    )

    await priceList.moveCategory(1, -1)
    await priceList.moveCategory(2, -1)

    expect(priceList.requests).toEqual([
      { method: 'PUT', path: '/api/admin/categories/order', body: { ids: [2, 1] } },
    ])
    expect(priceList.categories.value?.map(({ name }) => name)).toEqual(['Panini', 'Bibite'])
  })

  test.each<[string, Reply, string]>([
    ['no network', 'offline', 'Il server non risponde.'],
    ['a server error', { status: 500 }, 'Il server ha avuto un problema.'],
  ])('with %s goes back to the saved order, but as uncertain until the list is loaded again', async (_case, reply, message) => {
    const reordered = list(category(1, 'Bibite', [product(2, 'Birra'), product(1, 'Acqua'), product(3, 'Cola')]))
    const priceList = await openPriceList(drinks, reply, 'offline', reordered)

    expect(await priceList.moveProduct(1, 1)).toBe(`${message} Non sappiamo se il nuovo ordine è stato salvato.`)
    expect(priceList.products()).toEqual(['Acqua', 'Birra', 'Cola'])
    expect(priceList.uncertain.value).toBe(true)

    await priceList.load()
    expect(priceList.uncertain.value).toBe(true)

    // The order had been saved after all.
    await priceList.load()
    expect(priceList.uncertain.value).toBe(false)
    expect(priceList.products()).toEqual(['Birra', 'Acqua', 'Cola'])
  })

  test('when another device has changed the list shows the new one', async () => {
    const priceList = await openPriceList(drinks, { status: 409 }, list(category(1, 'Bibite', [product(5, 'Vino')])))

    expect(await priceList.moveProduct(1, 1)).toBe(
      'Il listino è cambiato da un altro dispositivo. Ora vedi quello aggiornato: riprova.',
    )
    expect(priceList.products()).toEqual(['Vino'])
  })
})

describe('counting the pieces', () => {
  const counted = (stock: number, last_adjustment = 0) => ({ ...unlimited, initial_quantity: 10, stock, last_adjustment })
  const stand = (stock: number, last = 0, more: object = { evening_open: false, cashier_seen_ago: 1000, operator_seen_ago: null }): Reply => ({
    status: 200, data: { categories: [category(1, 'Bibite', [product(1, 'Acqua', 100, counted(stock, last))])], ...more },
  })
  const shown = (priceList: Awaited<ReturnType<typeof openPriceList>>) => priceList.categories.value![0]!.products[0]!

  test('sends what was on the screen, with the sequence that makes it count once', async () => {
    const priceList = await openPriceList(stand(10, 2), stand(7, 3))
    expect(await priceList.countStock(shown(priceList), 7)).toEqual({ stock: 7 })
    expect(priceList.requests).toEqual([{ method: 'POST', path: '/api/admin/products/1/count', body: { counted: 7, stock: 10, sequence: 3 } }])
    expect(shown(priceList)).toMatchObject({ stock: 7, lastAdjustment: 3 })
  })

  test('answers with the stock the server has now: the same count may have been there already, with a sale after it', async () => {
    const priceList = await openPriceList(stand(10), stand(5, 1))
    expect(await priceList.countStock(shown(priceList), 7)).toEqual({ stock: 5 })
  })

  test('if the stock has changed the new one is shown, and nothing is said to be registered', async () => {
    const priceList = await openPriceList(stand(10), { status: 409 }, stand(8))
    expect(await priceList.countStock(shown(priceList), 7)).toEqual({ message: expect.stringMatching(/^Non registrato: la situazione è cambiata/), unsure: false })
    expect(shown(priceList).stock).toBe(8)
    expect(priceList.uncertain.value).toBe(false)
  })

  test.each<[string, Reply, RegExp, boolean]>([
    ['no answer', 'offline', /Non sappiamo se il conteggio è registrato/, true],
    ['a server error', { status: 500 }, /Non sappiamo se il conteggio è registrato/, true],
    ['the session over', { status: 401 }, /non è registrato: accedi di nuovo/, false],
    ['a refusal', { status: 422 }, /^Non registrato/, false],
  ])('with %s says whether it may be registered', async (_case, reply, message, unsure) => {
    const priceList = await openPriceList(stand(10), reply)
    expect(await priceList.countStock(shown(priceList), 7)).toEqual({ message: expect.stringMatching(message), unsure })
    expect(priceList.uncertain.value).toBe(unsure)
  })

  test('tells what is known of the evening and of the others, and without an answer the evening is not said to be closed', async () => {
    const priceList = await openPriceList(stand(10), stand(10, 0, {}), stand(10, 0, { evening_open: true, cashier_seen_ago: 60_000 }))
    expect(priceList.stand.value).toMatchObject({ eveningOpen: false, cashier: { state: 'here' }, operator: { state: 'never' } })
    await priceList.load()
    expect(priceList.stand.value).toEqual({ eveningOpen: true, cashier: { state: 'unknown' }, operator: { state: 'unknown' }, awaited: [] })
    await priceList.load()
    expect(priceList.stand.value).toMatchObject({ eveningOpen: true, cashier: { state: 'away', ago: 60_000 } })
  })

  test('a replaced device that will never come back is no longer waited for', async () => {
    const awaited = [{ id: 4, role: 'cashier', replaced_ago: 1000, seen_ago: null, queued: 2, refused: 0 }]
    const before = { evening_open: false, cashier_seen_ago: 1000, operator_seen_ago: 1000, awaited }
    const priceList = await openPriceList(stand(10, 0, before), 'offline', stand(10, 0, { ...before, awaited: [] }))
    expect(priceList.stand.value.awaited).toMatchObject([{ id: 4, role: 'cashier', seenAt: null, queued: 2 }])
    expect(await priceList.stopWaiting(4)).toMatch(/Il server non risponde/)
    expect(priceList.stand.value.awaited).toHaveLength(1)
    expect(await priceList.stopWaiting(4)).toBeNull()
    expect(priceList.requests.at(-1)).toMatchObject({ method: 'POST', path: '/api/admin/awaited/4/dismiss' })
    expect(priceList.stand.value.awaited).toEqual([])
  })

  test('what the counts have changed is told apart from sales and loads, and the quantity to type still adds up', () => {
    const item = { ...water, initialQuantity: 30, stock: 32, sold: 5, loaded: 10, adjusted: -3 }
    expect(explainStock('30', item)).toBe('Già venduti 5, caricati 10 e rettificati −3, in tutte le serate: ne restano 32.')
    expect(explainStock('20', item)).toBe('Già venduti 5, caricati 10 e rettificati −3, in tutte le serate: ne restano 22. Se invece i pezzi rimasti sono 20, scrivi 18.')
    expect(explainStock('30', { ...item, stock: 31, sold: 0, loaded: 0, adjusted: 1 })).toBe('Già rettificato +1, in tutte le serate: ne restano 31.')
  })
})
