<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { useElementVisibility } from '@vueuse/core'
import { CircleAlert, Hourglass, Minus, Pencil, Plus, Users } from '@lucide/vue'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardTitle } from '@/components/ui/card'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { addOne, addProduct, countAll, countOf, followPriceList, inCart, removeOne, totalCents, type CartChange, type Line } from '../cart'
import { useLocalStore, useSync } from '../injection'
import { useHiddenRows } from '../hidden-rows'
import { useKeyboardArea } from '../keyboard-area'
import { useLive } from '../live'
import type { Evening, NewOrder } from '../local-store'
import type { Order } from '../merge'
import { formatPrice } from '../money'
import type { ProductOnSale } from '../on-sale'
import { numberAfter } from '../numbering'
import { ownersOf, sameNameOrders } from '../open-orders'
import { MAX_CUSTOMER_LENGTH, MAX_NOTE_LENGTH } from '../operations'
import { availability, changesOf, notEnough, shortageOf, type Shortage } from '../stock'
import { isCovered } from '../open-windows'
import { useStockNews } from '../stock-news'
import CartChanges from './CartChanges.vue'
import ChangeCalculator from './ChangeCalculator.vue'
import ForceSale from './ForceSale.vue'
import HiddenRows from './HiddenRows.vue'
import NumberOwners from './NumberOwners.vue'
import OrderConfirmation from './OrderConfirmation.vue'
import ProductGrid from './ProductGrid.vue'
import SameNumber from './SameNumber.vue'
import SlipPad from './SlipPad.vue'
import StockNews from './StockNews.vue'

const SLOW_MS = 4000
/** After a change of screen, the second tap of a nervous finger must not press what has come under it. */
const SETTLE_MS = 500

/** `active` is false while something else is in its place. `serving` is false once the evening is closed, or another device works in place of this one: then nothing can be confirmed. */
const props = defineProps<{ evening: Evening; active: boolean; serving: boolean }>()
const store = useLocalStore()
const sync = useSync()
const priceList = useLive(store.priceList)
const orders = useLive(store.orders)

/** The order being prepared. Its id does not change until it is saved: that is why confirming twice creates one order. */
const id = ref(crypto.randomUUID() as string)
const lines = ref<Line[]>([])
const customer = ref('')
const note = ref('')
/** Given by the customer, in cents. Only to work out the change: it is neither saved nor sent. */
const received = ref<number | null>(null)
const total = computed(() => totalCents(lines.value))
const count = computed(() => countAll(lines.value))
/** Not the one being saved, which may already be among them. */
const others = computed(() => (orders.value ?? []).filter((order) => order.id !== id.value))
const sameName = computed(() => sameNameOrders(others.value, customer.value))

/** Read by the cashier on the paper slip. It belongs to this order: if this is given up, the next one is proposed as if nothing had been typed. */
const corrected = ref<number | null>(null)
const correcting = ref(false)
/** The number on the screen at the tap on «Conferma», kept until the order is saved or the question that follows is given up. */
const tapped = ref<number | null>(null)
const number = computed(() => tapped.value ?? corrected.value ?? props.evening.nextNumber)
const owners = computed(() => ownersOf(others.value, number.value))
const started = computed(
  () => lines.value.length > 0 || !!customer.value || !!note.value || received.value !== null || corrected.value !== null,
)

/** What is being saved, as it was when confirmed: whatever arrives meanwhile does not change it. */
const saving = ref<NewOrder | null>(null)
const busy = computed(() => saving.value !== null)
/** What was proposed when it was confirmed: it tells, after a restart, whether the order had been saved. */
const proposed = ref(0)
const confirmed = ref<NewOrder | null>(null)
const nameMissing = ref(false)
const failed = ref(false)
/** The device is taking too long, and may never answer. Until it does, nobody knows whether the order is saved. */
const slow = ref(false)
const clearing = ref(false)
const settling = ref(false)

/** What the cashier has not yet said to have seen. Until then nothing can be confirmed, not even by a tap already on its way. */
const changes = shallowRef<CartChange[]>([])
// Before the screen is drawn, so the cart and the products always show the same prices. What is being saved is left alone.
watch([priceList, busy], () => {
  if (!priceList.value || busy.value) return
  const followed = followPriceList(lines.value, priceList.value)
  lines.value = followed.lines
  if (followed.changes.length > 0) changes.value = [...changes.value, ...followed.changes]
})

/** The products of this order that the cashier has decided to sell even if there are not enough. */
const forced = ref<number[]>([])
/** In the cart there are more than this device knows of. */
const missing = computed(() => notEnough(lines.value, priceList.value ?? []))
const missingOf = (productId: number) => {
  const shortage = missing.value.find((other) => other.productId === productId)
  return shortage ? shortage.wanted - shortage.left : 0
}
/** Asked before selling what is not there. Kept while the question goes away. */
const asked = shallowRef<{ shortages: Shortage[]; go: () => void }>({ shortages: [], go: () => {} })
const asking = ref(false)

function ask(shortages: Shortage[], go: () => void) {
  asked.value = { shortages, go }
  asking.value = true
}

/** The open orders with the same number, by id: those the cashier is asked about, and those already accepted for this order. */
const sharing = shallowRef<string[]>([])
const askingNumber = ref(false)
const accepted = ref<string[]>([])

function share() {
  askingNumber.value = false
  accepted.value = [...accepted.value, ...sharing.value]
  settle()
  void confirm()
}

function correct() {
  askingNumber.value = false
  tapped.value = null
  correcting.value = true
}

function useNumber(typed: number) {
  correcting.value = false
  corrected.value = typed === props.evening.nextNumber ? null : typed
  settle()
}

function force() {
  asking.value = false
  forced.value = [...forced.value, ...asked.value.shortages.map(({ productId }) => productId)]
  // The second tap must not press what was behind the question.
  settle()
  asked.value.go()
}

/** Back to the cart as it was, whichever question was open. */
function giveUp() {
  asking.value = false
  askingNumber.value = false
  correcting.value = false
  tapped.value = null
  settle()
}

// Closed by another device: whatever was being asked no longer makes sense. The order stays as it is, and the screen says so.
watch(() => props.serving, () => {
  giveUp()
  clearing.value = false
  failed.value = false
})

const cart = useTemplateRef<HTMLElement>('cart')
const list = useTemplateRef<HTMLElement>('list')
const products = useTemplateRef<HTMLElement>('products')
const hidden = useHiddenRows(list, () => lines.value)
/** Up to the middle of the screen. */
const cartReached = useElementVisibility(cart, { rootMargin: '0px 0px -50% 0px' })
const area = useKeyboardArea()
/** The one of the search is still closing when the cart is back. */
const ownKeyboard = ref(false)
watch(area, (now, before) => {
  if (now && !before) ownKeyboard.value = props.active
}, { immediate: true })
const keyboard = computed(() => (ownKeyboard.value && props.active ? area.value : null))
const { items: news, at: newsAt, fresh } = useStockNews(() => props.active && !confirmed.value && !keyboard.value && !isCovered.value)
const newsChanges = computed(() => changesOf(news.value, priceList.value ?? []))
/** The room the cart had: it is kept while the cart moves above the keyboard. */
const room = ref({ width: 0, height: 0 })
/** With the keyboard open there is room for the name and the note, or for the amount: for those last used, until it closes. */
const typingAmount = ref(false)
watch(keyboard, (_area, before) => {
  if (!before && cart.value) room.value = { width: cart.value.offsetWidth, height: cart.value.offsetHeight }
})

/** One more, unless there are none left: then the cashier has to decide first, once for each order. */
function whenAvailable(productId: number, go: (product: ProductOnSale) => void) {
  // While saving, what is on the screen is what is being confirmed.
  if (busy.value) return
  const product = priceList.value?.flatMap(({ products }) => products).find(({ id }) => id === productId)
  if (!product) return
  const quantity = countOf(lines.value, productId)
  if (availability(product, quantity).state !== 'sold-out' || forced.value.includes(productId)) return go(product)
  ask([shortageOf(product, quantity + 1)], () => whenAvailable(productId, go))
}

const more = (productId: number) => whenAvailable(productId, () => (lines.value = addOne(lines.value, productId)))
const add = ({ id: productId }: ProductOnSale) => whenAvailable(productId, addToCart)

async function addToCart(product: ProductOnSale) {
  lines.value = addProduct(lines.value, product)
  await nextTick()
  // Beside the products the cart scrolls on its own: the line just changed must be in sight.
  const box = list.value
  const row = box?.querySelector<HTMLElement>(`[data-product="${product.id}"]`)
  if (box && row) box.scrollTop = Math.max(row.offsetTop + row.offsetHeight - box.clientHeight, Math.min(box.scrollTop, row.offsetTop))
}

function startOver() {
  id.value = crypto.randomUUID()
  lines.value = []
  customer.value = ''
  note.value = ''
  received.value = null
  changes.value = []
  forced.value = []
  corrected.value = null
  accepted.value = []
  nameMissing.value = false
  failed.value = false
  clearing.value = false
}

function settle() {
  settling.value = true
  setTimeout(() => (settling.value = false), SETTLE_MS)
}

/** From the top, wherever the previous screen was. */
async function scrollToTop() {
  await nextTick()
  window.scrollTo({ top: 0 })
  products.value?.scrollTo({ top: 0 })
}

function acknowledge(seen: CartChange[]) {
  changes.value = changes.value.filter((change) => !seen.includes(change))
  // The second tap must not press what was behind the notice.
  settle()
}

/** Closes the keyboard, if open: the notice needs the whole screen. */
const showChanges = () => (document.activeElement as HTMLElement | null)?.blur()

async function confirm() {
  if (busy.value) return
  const shown = number.value
  tapped.value = null
  if (count.value === 0 || changes.value.length > 0) return
  nameMissing.value = !customer.value.trim()
  if (nameMissing.value) {
    typingAmount.value = false
    await nextTick()
    document.getElementById('customer')?.focus()
    return
  }
  tapped.value = shown
  // Another device may have sold the last ones while they were in this cart.
  const shortages = missing.value.filter(({ productId }) => !forced.value.includes(productId))
  if (shortages.length > 0) return ask(shortages, confirm)
  const order = {
    id: id.value,
    number: shown,
    customer: customer.value.trim(),
    note: note.value.trim(),
    lines: inCart(lines.value),
  }
  saving.value = order
  proposed.value = props.evening.nextNumber
  failed.value = false
  const timer = setTimeout(() => (slow.value = true), SLOW_MS)
  try {
    const unanswered = await store.confirmOrder(order, [...accepted.value])
    if (unanswered.length > 0) {
      sharing.value = unanswered.map((other) => other.id)
      askingNumber.value = true
      return
    }
    const given = received.value
    startOver()
    received.value = given
    confirmed.value = order
    settle()
    void scrollToTop()
    sync.now()
  } catch (error) {
    console.error('Order not saved', error)
    // Without an evening the screen already says why, and the order can be confirmed as soon as there is one.
    failed.value = props.serving
  } finally {
    clearTimeout(timer)
    slow.value = false
    saving.value = null
    if (!askingNumber.value) tapped.value = null
  }
}

function next() {
  confirmed.value = null
  received.value = null
  settle()
  void scrollToTop()
}

/** Starts again a cancelled order, as if its products had just been tapped: at the prices of now, and with the next slip. */
function redo(order: Order) {
  if (inProgress.value) return
  next()
  const followed = priceList.value ? followPriceList(order.lines, priceList.value) : { lines: order.lines, changes: [] }
  lines.value = followed.lines
  changes.value = followed.changes
  customer.value = order.customer
  note.value = order.note ?? ''
}
/** Once confirmed there is nothing left to lose. */
const inProgress = computed(() => started.value && !confirmed.value)
/** The last order is still on the screen, for its slip and its change. */
const showing = computed(() => confirmed.value !== null)
const giving = computed(() => showing.value && received.value !== null)
/** To be made again elsewhere, if this device is no longer the one at work. */
const draft = computed(() => (inProgress.value ? { lines: inCart(lines.value), customer: customer.value.trim(), note: note.value.trim(), totalCents: total.value } : null))
defineExpose({ inProgress, draft, showing, giving, redo, next })
</script>

<template>
  <OrderConfirmation v-if="confirmed" v-model:received="received" :order="confirmed" :settling="settling" @next="next" />

  <div v-show="!confirmed" :inert="settling" class="mb-6 lg:mb-0 lg:grid lg:min-h-0 lg:grow lg:grid-cols-[minmax(0,1fr)_26rem] lg:grid-rows-[minmax(0,1fr)_auto] lg:gap-x-6">
    <!-- `relative` wherever something scrolls: text for screen readers is positioned, and would otherwise stretch the page. -->
    <div class="flex min-w-0 flex-col lg:min-h-0">
      <div ref="products" class="relative min-w-0 lg:-m-1 lg:min-h-0 lg:grow lg:basis-0 lg:overflow-y-auto lg:p-1">
        <ProductGrid :categories="priceList" :lines="lines" :changes="fresh ? newsChanges : []" @add="add" />
      </div>
      <!-- On a small screen above the products, and always in sight. -->
      <StockNews
        :changes="newsChanges"
        :at="newsAt"
        :fresh="fresh"
        class="max-lg:sticky max-lg:top-under-header max-lg:z-10 max-lg:order-first max-lg:-mt-3 max-lg:mb-2"
      />
    </div>

    <section
      ref="cart"
      aria-labelledby="cart-title"
      class="scroll-mb-4 lg:row-span-2 lg:min-h-0"
      @focusin="ownKeyboard = true"
      :style="keyboard && { height: `${room.height}px` }"
    >
      <!-- As tall as the screen, or more if the screen is too low, so the button stays still while the cart fills up. With the keyboard open, only what is
           needed to type and confirm, in the part of the screen left free. -->
      <Card
        :class="[
          'gap-2.5 px-4 py-3 lg:py-2',
          keyboard ? 'fixed z-20 overflow-y-auto shadow-xl' : 'relative lg:h-full lg:min-h-fit',
        ]"
        :style="keyboard && { top: `${keyboard.top + 8}px`, height: `${keyboard.height - 16}px`, width: `${room.width}px` }"
      >
        <div class="flex shrink-0 items-center justify-between gap-4">
          <CardTitle id="cart-title" as="h2" class="flex min-w-0">
            <Button
              type="button"
              variant="outline"
              :class="['h-12 w-full touch-manipulation gap-2.5 px-3 py-0 max-sm:gap-1.5 max-sm:px-2', corrected !== null && 'border-2 border-foreground bg-note hover:bg-note']"
              :disabled="busy"
              @click="correcting = true"
            >
              <span class="flex flex-col text-left text-base leading-5">
                <span>Foglietto n.</span>
                <span v-if="corrected !== null">corretto</span>
              </span>
              {{ ' ' }}
              <span :class="['leading-none font-bold tabular-nums', number > 99_999 ? 'text-3xl max-sm:text-2xl' : 'text-4xl']">{{ number }}</span>
              <Pencil role="img" aria-label="Correggi" class="max-sm:sr-only" />
            </Button>
          </CardTitle>
          <Button v-if="!keyboard" type="button" variant="outline" size="sm" :disabled="busy || !started" @click="clearing = true">
            Svuota<span class="sr-only"> carrello</span>
          </Button>
        </div>

        <!-- Always one line, whatever it says. -->
        <NumberOwners v-show="!keyboard" :owners="owners" class="-my-2 shrink-0">
          {{ corrected === null ? 'Tocca il numero se il foglietto è diverso.' : `Al posto del n. ${evening.nextNumber}, quello proposto.` }}
        </NumberOwners>

        <div v-show="!keyboard" ref="list" class="relative min-h-16 shrink-0 grow border-y lg:shrink lg:basis-0 lg:overflow-y-auto">
          <ul v-if="lines.length > 0" aria-label="Carrello" class="divide-y">
            <li v-for="line in lines" :key="line.productId" :data-product="line.productId" class="flex items-center gap-2 py-0.5">
              <span :class="['min-w-0 grow', line.quantity === 0 && 'text-muted-foreground line-through']">
                <span class="block leading-tight font-semibold wrap-anywhere">{{ line.name }}</span>
                <span class="flex flex-wrap gap-x-2 whitespace-nowrap">
                  <span class="tabular-nums">{{ formatPrice(line.priceCents * line.quantity) }} €</span>
                  <strong v-if="missingOf(line.productId)" class="text-destructive">
                    {{ missingOf(line.productId) === 1 ? 'ne manca 1' : `ne mancano ${missingOf(line.productId)}` }}
                  </strong>
                </span>
              </span>
              <Button
                type="button"
                variant="outline"
                size="icon"
                class="touch-manipulation"
                :aria-label="`Togli un ${line.name}`"
                :disabled="busy || line.quantity === 0"
                @click="lines = removeOne(lines, line.productId)"
              >
                <Minus aria-hidden="true" />
              </Button>
              <strong class="min-w-9 text-center text-xl tabular-nums">{{ line.quantity }}</strong>
              <Button
                type="button"
                variant="outline"
                size="icon"
                class="touch-manipulation"
                :aria-label="`Aggiungi un ${line.name}`"
                :disabled="busy"
                @click="more(line.productId)"
              >
                <Plus aria-hidden="true" />
              </Button>
            </li>
          </ul>
          <p v-else class="py-4 text-muted-foreground">Tocca i prodotti per aggiungerli.</p>
        </div>

        <!-- Always there, so that nothing moves when it has something to say. -->
        <HiddenRows v-show="!keyboard" v-bind="hidden" class="-my-2 hidden h-6 shrink-0 lg:flex" />

        <!-- Above the fields, so what appears here takes room from the list and moves nothing below. -->
        <div class="flex min-h-0 flex-col gap-2 overflow-y-auto empty:hidden">
          <Alert v-if="slow" class="shrink-0">
            <Hourglass aria-hidden="true" />
            <AlertDescription>
              Sto ancora salvando: aspetta. Se non cambia nulla, chiudi l'app e riaprila, senza eliminarla.
              <template v-if="numberAfter(number) !== proposed">
                Se propone ancora il foglietto n. {{ proposed }}, rifai l'ordine; altrimenti è già salvato.
              </template>
              <!-- The slip just before the one proposed: afterwards the same one is proposed, saved or not. -->
              <template v-else>
                Poi scrivi {{ number }} come numero: se risulta di {{ customer }}, l'ordine è già salvato; altrimenti rifallo.
              </template>
            </AlertDescription>
          </Alert>
          <Alert v-if="failed" variant="destructive" class="shrink-0">
            <CircleAlert aria-hidden="true" />
            <AlertDescription>L'ordine non è stato salvato. Il carrello è ancora qui: tocca di nuovo «Conferma ordine».</AlertDescription>
          </Alert>
          <p v-if="sameName.length > 0" role="status" class="flex shrink-0 items-center gap-2 leading-tight font-semibold">
            <Users aria-hidden="true" class="size-6 shrink-0" />
            <span v-if="sameName.length === 1">C'è già un ordine aperto con questo nome: n. {{ sameName[0]!.number }}. Conta il numero.</span>
            <span v-else>
              Ci sono già {{ sameName.length }} ordini aperti con questo nome, l'ultimo è il n. {{ sameName.at(-1)!.number }}. Conta il
              numero.
            </span>
          </p>
          <p v-if="note.length >= MAX_NOTE_LENGTH" role="status" class="shrink-0 text-base font-semibold">
            La nota è arrivata al limite di {{ MAX_NOTE_LENGTH }} caratteri.
          </p>
          <FieldError v-if="nameMissing" id="customer-problem" class="shrink-0">Scrivi il nome del cliente.</FieldError>
        </div>

        <div
          v-show="!keyboard || !typingAmount"
          class="grid shrink-0 grid-cols-[auto_1fr] items-center gap-x-3 gap-y-2"
          @focusin="typingAmount = false"
        >
          <FieldLabel for="customer">Nome<span class="sr-only"> del cliente</span></FieldLabel>
          <Input
            id="customer"
            v-model="customer"
            autocomplete="off"
            autocapitalize="words"
            autocorrect="off"
            spellcheck="false"
            enterkeyhint="done"
            placeholder="Obbligatorio"
            :maxlength="MAX_CUSTOMER_LENGTH"
            :disabled="busy"
            :aria-invalid="nameMissing"
            :aria-describedby="nameMissing ? 'customer-problem' : undefined"
            @update:model-value="nameMissing = false"
            @keydown.enter="($event.target as HTMLElement).blur()"
          />
          <FieldLabel for="note">Nota</FieldLabel>
          <Input
            id="note"
            v-model="note"
            autocomplete="off"
            enterkeyhint="done"
            placeholder="Facoltativa, per esempio allergie"
            :maxlength="MAX_NOTE_LENGTH"
            :disabled="busy"
            @keydown.enter="($event.target as HTMLElement).blur()"
          />
        </div>

        <p class="flex shrink-0 items-baseline justify-between gap-4 text-xl font-semibold" aria-live="polite">
          <span>Totale<template v-if="count > 0"> · {{ count }} {{ count === 1 ? 'pezzo' : 'pezzi' }}</template></span>
          <strong class="text-4xl leading-none tabular-nums">{{ formatPrice(total) }} €</strong>
        </p>
        <!-- One for each order, so nothing typed for a customer is left for the next. -->
        <ChangeCalculator
          v-show="!keyboard || typingAmount"
          :key="id"
          v-model="received"
          :total="total"
          :disabled="busy"
          class="shrink-0"
          @focusin="typingAmount = true"
        />
        <!-- In its place, so a tap meant to confirm does nothing worse than close the keyboard. -->
        <Button v-if="changes.length > 0" type="button" size="lg" variant="outline" class="touch-manipulation border-2 bg-note" @click="showChanges">
          Prima leggi l'avviso
        </Button>
        <Button
          v-else
          type="button"
          size="lg"
          class="touch-manipulation"
          :disabled="busy || count === 0"
          @click="confirm"
        >
          Conferma ordine
        </Button>
      </Card>
    </section>

    <!-- Below the products and never over the cart, where the buttons in use are. On a small screen, at the bottom. -->
    <CartChanges
      v-if="changes.length > 0 && !keyboard"
      :changes="changes"
      class="sticky bottom-2 z-10 mt-4 lg:static lg:col-start-1 lg:mt-3"
      @seen="acknowledge"
    />

    <!-- On a small screen the cart is below the products. Once it is there, the bar would only cover it. -->
    <div
      v-else-if="count > 0"
      :class="['sticky bottom-0 -mx-6 mt-4 border-t bg-background px-6 py-3 lg:hidden', cartReached && 'invisible']"
    >
      <Button type="button" size="lg" class="w-full justify-between" @click="cart?.scrollIntoView({ block: 'end' })">
        <span>Carrello ({{ count }})</span>
        <span class="tabular-nums">{{ formatPrice(total) }} €</span>
      </Button>
    </div>
  </div>

  <ForceSale :open="asking" :shortages="asked.shortages" @force="force" @close="giveUp" />
  <SameNumber
    :open="askingNumber"
    :number="number"
    :asked="sharing"
    :orders="others.filter((order) => sharing.includes(order.id))"
    @accept="share"
    @correct="correct"
    @close="giveUp"
  />
  <SlipPad :open="correcting" :number="number" :orders="others" @use="useNumber" @close="giveUp" />

  <Dialog :open="clearing" @update:open="clearing = $event">
    <DialogContent :aria-describedby="undefined">
      <DialogHeader>
        <DialogTitle>Svuotare il carrello?</DialogTitle>
      </DialogHeader>
      <p v-if="corrected !== null">
        Il numero corretto non vale più: il foglietto torna al n. {{ evening.nextNumber }}.
      </p>
      <p>Si cancellano anche il nome, la nota e il resto. Gli ordini già confermati non cambiano.</p>
      <DialogFooter>
        <Button type="button" variant="outline" size="lg" @click="clearing = false">Continua l'ordine</Button>
        <Button type="button" variant="destructive" size="lg" @click="startOver">Svuota carrello</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
