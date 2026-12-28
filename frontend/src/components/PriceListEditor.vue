<script setup lang="ts">
import { nextTick, onMounted, onUnmounted, ref, useTemplateRef, watch } from 'vue'
import { CircleAlert, Pencil, Plus } from '@lucide/vue'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useApi, useSession } from '../injection'
import { formatPrice } from '../money'
import { createPriceList, type Category, type Product } from '../price-list'
import { openDraft, type Draft } from '../price-list-draft'
import MoveButtons from './MoveButtons.vue'
import PriceListDialog from './PriceListDialog.vue'

const priceList = createPriceList(useApi(), useSession().check)
const { categories, uncertain } = priceList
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
let reload: ReturnType<typeof setTimeout> | undefined
let left = false

async function reloadUncertain() {
  clearTimeout(reload)
  if (left || document.hidden || !uncertain.value || openDraft.value) return
  await priceList.load()
  clearTimeout(reload)
  if (uncertain.value && !left) reload = setTimeout(reloadUncertain, RELOAD_EVERY)
}

watch([uncertain, openDraft], reloadUncertain)
onMounted(() => document.addEventListener('visibilitychange', reloadUncertain))
onUnmounted(() => {
  left = true
  clearTimeout(reload)
  document.removeEventListener('visibilitychange', reloadUncertain)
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
    },
  })

async function close() {
  openDraft.value = null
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
      <h2 id="price-list-title" ref="heading" tabindex="-1" class="text-2xl font-bold outline-none">Listino</h2>
      <Button v-if="categories?.length" type="button" :aria-disabled="uncertain" @click="editCategory($event, null)">
        <Plus aria-hidden="true" />
        Aggiungi categoria
      </Button>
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
            <TableHead><span class="sr-only">Azioni</span></TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow v-for="(product, position) in category.products" :key="product.id">
            <TableCell class="w-full">
              <span class="mr-2 wrap-anywhere">{{ product.name }}</span>
              <Badge v-if="!product.active">Non attivo</Badge>
              <!-- On a phone there is no room for the price column. -->
              <span class="block tabular-nums sm:hidden">{{ formatPrice(product.priceCents) }} €</span>
            </TableCell>
            <TableCell class="hidden text-right whitespace-nowrap tabular-nums sm:table-cell">{{ formatPrice(product.priceCents) }} €</TableCell>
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
  </section>
</template>
