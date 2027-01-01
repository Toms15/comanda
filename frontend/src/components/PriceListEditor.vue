<script setup lang="ts">
import { nextTick, onMounted, onUnmounted, ref, useTemplateRef, watch } from 'vue'
import { CircleAlert, ClipboardList, Pencil, Plus } from '@lucide/vue'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useApi, useSession } from '../injection'
import { formatPrice } from '../money'
import { createPriceList, type Category, type Product } from '../price-list'
import { openDraft, type Draft } from '../price-list-draft'
import { formatSyncTime } from '../sync-text'
import { availability } from '../stock'
import CountProducts from './CountProducts.vue'
import MoveButtons from './MoveButtons.vue'
import PriceListDialog from './PriceListDialog.vue'

const priceList = createPriceList(useApi(), useSession().check)
const { categories, uncertain, receivedAt } = priceList
const problem = ref<string | null>(null)
const loading = ref(false)
/** Read aloud by screen readers. */
const announcement = ref('')
const heading = useTemplateRef<HTMLElement>('heading')
let opener: HTMLElement | null = null

onMounted(load)

async function load() {
  if (loading.value) return
  loading.value = true
  problem.value = null
  problem.value = await priceList.load()
  loading.value = false
}

/** While the list may be old it is loaded again until the server answers. An open form does so when it is saved again. */
const RELOAD_EVERY = 3000
/** Otherwise only now and then, because the stock goes down while the cashier sells. An open form keeps what is typed in it. */
const REFRESH_EVERY = 15_000
/** To show the day of a list that has been there since yesterday. */
const now = ref(Date.now())
let reload: ReturnType<typeof setTimeout> | undefined
let left = false

async function keepFresh() {
  clearTimeout(reload)
  if (left || document.hidden || (openDraft.value && uncertain.value)) return
  if (uncertain.value) await priceList.load()
  clearTimeout(reload)
  if (!left) reload = uncertain.value ? setTimeout(keepFresh, RELOAD_EVERY) : setTimeout(refresh, REFRESH_EVERY)
}

/** A failure says nothing: the time beside the title tells how old the list is. */
async function refresh() {
  now.value = Date.now()
  if (!document.hidden && !uncertain.value && categories.value) await priceList.load()
  await keepFresh()
}

watch([uncertain, openDraft], keepFresh)
onMounted(keepFresh)
onMounted(() => document.addEventListener('visibilitychange', refresh))
onUnmounted(() => {
  left = true
  clearTimeout(reload)
  document.removeEventListener('visibilitychange', refresh)
})

/** `event`, because in Safari a click does not focus the button: `activeElement` would not be it. */
function open(event: Event, draft: Draft) {
  if (uncertain.value) return
  opener = event.currentTarget as HTMLElement
  problem.value = null
  openDraft.value = draft
}

const editCategory = (event: Event, category: Category | null) =>
  open(event, {
    attempt: {},
    kind: 'category',
    original: category && { id: category.id, name: category.name, active: category.active },
    form: { name: category?.name ?? '', active: category?.active ?? true },
  })

const editProduct = (event: Event, category: Category, product: Product | null) =>
  open(event, {
    attempt: {},
    kind: 'product',
    original: product && { ...product, categoryId: category.id },
    form: {
      categoryId: category.id,
      name: product?.name ?? '',
      price: product ? formatPrice(product.priceCents) : '',
      active: product?.active ?? true,
      limited: product !== null && product.initialQuantity !== null,
      initial: product?.initialQuantity?.toString() ?? '',
      threshold: product && product.initialQuantity !== null ? String(product.lowStockThreshold) : '',
    },
  })

/** What the cashier sees about the stock, in words. */
function stockNote({ initialQuantity, lowStockThreshold, stock, status }: Product): string | null {
  if (status === 'reworking') return 'In rifacimento'
  const { state } = availability({ stock: initialQuantity === null ? null : { quantity: stock, threshold: lowStockThreshold }, status }, 0)
  return state === 'sold-out' ? 'Esaurito' : state === 'low' ? 'Sotto soglia' : null
}

const counting = ref(false)
function count(event: Event) {
  if (uncertain.value) return
  opener = event.currentTarget as HTMLElement
  problem.value = null
  counting.value = true
}

async function close() {
  openDraft.value = null
  counting.value = false
  await nextTick()
  // The dialog gives the focus back in a timeout of its own: this one comes after it.
  setTimeout(() => {
    if (opener?.isConnected) opener.focus()
    else heading.value?.focus({ preventScroll: true })
  })
}

function saved(name: string) {
  announcement.value = `Salvato: ${name}`
  void close()
}

async function move(kind: 'moveCategory' | 'moveProduct', items: readonly { id: number; name: string }[], index: number, step: -1 | 1) {
  if (uncertain.value) return
  const item = items[index]!
  problem.value = null
  announcement.value = `${item.name}: posizione ${index + step + 1} di ${items.length}`
  const failure = await priceList[kind](item.id, step)
  // An uncertain list has its own message, which goes away when the list is loaded again.
  if (failure && !uncertain.value) problem.value = failure
}
</script>

<template>
  <section class="mx-auto mb-10 flex w-full max-w-4xl flex-col gap-6" aria-labelledby="price-list-title">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2 id="price-list-title" ref="heading" tabindex="-1" class="text-2xl font-bold outline-none">Listino</h2>
        <p v-if="receivedAt !== null" class="compact:text-sm">
          Ultimo aggiornamento: <strong class="tabular-nums">{{ formatSyncTime(receivedAt, now) }}</strong>
        </p>
      </div>
      <div v-if="categories?.length" class="flex flex-wrap gap-2">
        <Button type="button" variant="outline" :aria-disabled="uncertain" @click="count">
          <ClipboardList aria-hidden="true" />
          Conta i pezzi
        </Button>
        <Button type="button" :aria-disabled="uncertain" @click="editCategory($event, null)">
          <Plus aria-hidden="true" />
          Aggiungi categoria
        </Button>
      </div>
    </div>

    <p class="sr-only" role="status">{{ announcement }}</p>

    <!-- Sticky: the list can be long, and the message is about the rows below. -->
    <Alert v-if="uncertain && !openDraft" variant="destructive" class="sticky top-2 z-10">
      <CircleAlert aria-hidden="true" />
      <AlertDescription class="max-sm:text-base">
        Modifica incerta: il listino potrebbe non essere aggiornato. Controlla la rete.
      </AlertDescription>
    </Alert>
    <Alert v-else-if="problem" variant="destructive" class="sticky top-2 z-10">
      <CircleAlert aria-hidden="true" />
      <AlertDescription class="max-sm:text-base">{{ problem }}</AlertDescription>
    </Alert>

    <template v-if="!categories">
      <p v-if="loading">Caricamento del listino…</p>
      <Button v-else type="button" class="self-start" @click="load">Riprova</Button>
    </template>

    <Empty v-else-if="categories.length === 0" class="border">
      <EmptyHeader>
        <EmptyTitle>Il listino è vuoto</EmptyTitle>
        <EmptyDescription>Comincia da una categoria, per esempio «Panini». Poi aggiungi i suoi prodotti.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button type="button" :aria-disabled="uncertain" @click="editCategory($event, null)">
          <Plus aria-hidden="true" />
          Aggiungi categoria
        </Button>
      </EmptyContent>
    </Empty>

    <section
      v-for="(category, index) in categories"
      :key="category.id"
      class="overflow-hidden rounded-xl border"
      :aria-labelledby="`category-${category.id}`"
    >
      <div class="bg-muted flex flex-wrap items-center gap-x-3 gap-y-1 border-b px-3 py-2">
        <h3 :id="`category-${category.id}`" class="text-xl font-bold wrap-anywhere compact:text-base">{{ category.name }}</h3>
        <Badge v-if="!category.active" class="bg-background">Non attiva</Badge>
        <span class="ml-auto inline-flex">
          <MoveButtons
            :name="category.name"
            :first="index === 0"
            :last="index === categories!.length - 1"
            :locked="uncertain"
            @move="(step) => move('moveCategory', categories!, index, step)"
          />
          <Button type="button" variant="ghost" size="icon" :aria-label="`Modifica ${category.name}`" :aria-disabled="uncertain" @click="editCategory($event, category)">
            <Pencil aria-hidden="true" />
          </Button>
        </span>
      </div>

      <Table v-if="category.products.length > 0">
        <TableCaption class="sr-only">Prodotti di {{ category.name }}</TableCaption>
        <TableHeader>
          <TableRow>
            <TableHead>Prodotto</TableHead>
            <TableHead class="hidden text-right sm:table-cell">Prezzo</TableHead>
            <TableHead class="hidden text-right sm:table-cell">Giacenza</TableHead>
            <TableHead><span class="sr-only">Azioni</span></TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow v-for="(product, position) in category.products" :key="product.id">
            <TableCell class="w-full">
              <span class="mr-2 wrap-anywhere">{{ product.name }}</span>
              <Badge v-if="!product.active">Non attivo</Badge>
              <Badge v-if="stockNote(product)" class="border-foreground">{{ stockNote(product) }}</Badge>
              <!-- On a phone there is no room for the other columns. -->
              <span class="block tabular-nums sm:hidden">
                {{ formatPrice(product.priceCents) }} €<template v-if="product.initialQuantity !== null"> · <span class="whitespace-nowrap">giacenza {{ product.stock }}</span></template>
              </span>
            </TableCell>
            <TableCell class="hidden text-right whitespace-nowrap tabular-nums sm:table-cell">{{ formatPrice(product.priceCents) }} €</TableCell>
            <TableCell class="hidden text-right whitespace-nowrap tabular-nums sm:table-cell">
              {{ product.initialQuantity === null ? 'Illimitata' : product.stock }}
            </TableCell>
            <TableCell class="whitespace-nowrap">
              <MoveButtons
                :name="product.name"
                :first="position === 0"
                :last="position === category.products.length - 1"
                :locked="uncertain"
                @move="(step) => move('moveProduct', category.products, position, step)"
              />
              <Button type="button" variant="ghost" size="icon" :aria-label="`Modifica ${product.name}`" :aria-disabled="uncertain" @click="editProduct($event, category, product)">
                <Pencil aria-hidden="true" />
              </Button>
            </TableCell>
          </TableRow>
        </TableBody>
      </Table>
      <p v-else class="text-muted-foreground px-3 pt-3">Nessun prodotto in questa categoria.</p>

      <div class="p-3">
        <Button type="button" variant="outline" :aria-label="`Aggiungi prodotto a ${category.name}`" :aria-disabled="uncertain" @click="editProduct($event, category, null)">
          <Plus aria-hidden="true" />
          Aggiungi prodotto
        </Button>
      </div>
    </section>

    <PriceListDialog
      v-if="categories && openDraft"
      :draft="openDraft"
      :categories="categories"
      :price-list="priceList"
      @close="close"
      @saved="saved"
    />
    <CountProducts v-if="categories && counting" :categories="categories" :price-list="priceList" :now="now" @close="close" />
  </section>
</template>
