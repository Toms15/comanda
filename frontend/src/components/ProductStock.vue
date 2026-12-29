<script setup lang="ts">
import { computed, onScopeDispose, ref, useTemplateRef } from 'vue'
import { Ban, CircleCheck, CookingPot } from '@lucide/vue'
import { Button } from '@/components/ui/button'
import { useLocalStore, useSync } from '../injection'
import { useLive } from '../live'
import type { ProductOnSale } from '../on-sale'
import { MAX_QUANTITY, type ProductStatus } from '../operations'
import { createSteady } from '../steady'
import type { Load } from '../stock'
import { formatSyncTime } from '../sync-text'
import CorrectLoad from './CorrectLoad.vue'
import QuantityField from './QuantityField.vue'

const QUANTITIES = [10, 20, 30]
const STATES = [
  { status: 'available', name: 'Disponibile', icon: CircleCheck },
  { status: 'reworking', name: 'In rifacimento', icon: CookingPot },
  { status: 'sold_out', name: 'Esaurito', icon: Ban },
] as const satisfies { status: ProductStatus; name: string; icon: object }[]
/** Loads on the screen at first, and added each time. */
const LOADS = 5
const SLOW_MS = 4000
/** After a load, a second one takes a decision: a nervous finger is still tapping on the first. */
const LOADED_MS = 1000
/** What has just come under the finger. */
const ARRIVED_MS = 500

const props = defineProps<{ product: ProductOnSale }>()
const store = useLocalStore()
const sync = useSync()
const loads = useLive(() => store.loads(props.product.id))
const shownLoads = ref(LOADS)

const steady = createSteady()
const blocked = ref(false)
let release: ReturnType<typeof setTimeout> | undefined
function showBlocked() {
  clearTimeout(release)
  const { ids, next } = steady.blocked()
  blocked.value = ids.size > 0
  if (blocked.value) release = setTimeout(showBlocked, Math.ceil(next))
}
function block(ms: number) {
  steady.slid(['panel'], ms)
  showBlocked()
}
function touched(event: PointerEvent) {
  steady.touched('panel', event.timeStamp)
  showBlocked()
}
block(ARRIVED_MS)
onScopeDispose(() => clearTimeout(release))
/** The Enter key of a field is not a tap. */
const free = (event: Event) => steady.ready('panel', event instanceof MouseEvent && event.detail !== 0)

const busy = ref(false)
const slow = ref(false)
const failed = ref(false)
const message = ref('')
const correcting = ref<Load | null>(null)
const otherLoad = useTemplateRef<InstanceType<typeof QuantityField>>('otherLoad')
const otherExpected = useTemplateRef<InstanceType<typeof QuantityField>>('otherExpected')

const pieces = (count: number) => (count === 1 || count === -1 ? `${count} pezzo` : `${count} pezzi`)
const help = computed(() =>
  props.product.stock
    ? 'I pezzi caricati si sommano a quelli che ci sono, e il prodotto torna disponibile.'
    : 'Non ha una quantità, quindi la cassa vede solo lo stato. I carichi lo rimettono disponibile.',
)

async function save(change: () => Promise<void>, done: string) {
  if (busy.value) return false
  busy.value = true
  failed.value = false
  const timer = setTimeout(() => (slow.value = true), SLOW_MS)
  try {
    await change()
    message.value = done
    sync.now()
    return true
  } catch (error) {
    console.error('Stock not saved', error)
    failed.value = true
    return false
  } finally {
    clearTimeout(timer)
    slow.value = false
    busy.value = false
  }
}

const wrongQuantity = () => (message.value = `Scrivi un numero da 1 a ${MAX_QUANTITY}.`)

async function load(event: Event, quantity: number | null) {
  if (!free(event) || busy.value) return
  if (quantity === null) return wrongQuantity()
  const { id, stock } = props.product
  const done = stock ? `da ${stock.quantity} a ${pieces(stock.quantity + quantity)}` : 'di nuovo disponibile'
  // From the tap and not from the save, or the second tap would find the buttons free.
  block(LOADED_MS)
  if (await save(() => store.loadStock(id, quantity), `${quantity === 1 ? 'Caricato 1' : `Caricati ${quantity}`}: ${done}.`)) otherLoad.value?.clear()
}

function setStatus(event: Event, status: ProductStatus) {
  // Again, it would only forget how many are expected.
  if (!free(event) || status === props.product.status) return
  void save(() => store.setProductStatus(props.product.id, status), `Ora la cassa lo vede «${STATES.find((state) => state.status === status)!.name}».`)
}

async function expect(event: Event, quantity: number | null) {
  if (!free(event)) return
  const done = quantity === null ? 'Quantità prevista tolta.' : `La cassa sa che ne ${quantity === 1 ? 'arriva 1' : `arrivano ${quantity}`}.`
  if (await save(() => store.setProductStatus(props.product.id, 'reworking', quantity), done)) otherExpected.value?.clear()
}
const expectOther = (event: Event, quantity: number | null) => (quantity === null ? void wrongQuantity() : expect(event, quantity))

function openCorrection(event: Event, load: Load) {
  if (free(event) && !busy.value) correcting.value = load
}
function closeCorrection() {
  correcting.value = null
  block(ARRIVED_MS)
}
async function correct({ id, actual }: Load, to: number) {
  closeCorrection()
  const { stock, status } = props.product
  const taken = actual - to
  const done = stock ? `da ${stock.quantity} a ${pieces(stock.quantity - taken)}` : `da ${actual} a ${to}`
  const reminder = to === 0 && status === 'available' ? ' Se è ancora in rifacimento, segnalo di nuovo.' : ''
  await save(() => store.correctLoad(id, actual, to), `Carico corretto: ${done}.${reminder}`)
}
</script>

<template>
  <section aria-labelledby="stock-title" class="flex min-w-0 flex-col gap-3" @pointerdown.capture="touched">
    <div class="flex items-start justify-between gap-4 border-b-2 border-foreground pb-2">
      <h3 id="stock-title" tabindex="-1" class="min-w-0 text-2xl leading-tight font-bold wrap-anywhere outline-none">{{ product.name }}</h3>
      <p class="shrink-0 text-3xl leading-none font-bold tabular-nums" data-quantity>
        <template v-if="product.stock">{{ product.stock.quantity }} <span class="text-xl">pz</span></template>
        <span v-else class="text-xl">Illimitata</span>
      </p>
    </div>

    <div role="group" aria-label="Stato" class="grid grid-cols-3 gap-2">
      <Button
        v-for="{ status, name, icon } in STATES"
        :key="status"
        type="button"
        :variant="product.status === status ? 'default' : 'outline'"
        class="min-h-16 min-w-0 touch-manipulation flex-col gap-0.5 border-2 px-1 text-base leading-tight whitespace-normal max-[23rem]:text-sm sm:text-lg"
        :aria-pressed="product.status === status"
        :aria-disabled="blocked || undefined"
        @click="setStatus($event, status)"
      >
        <component :is="icon" aria-hidden="true" class="size-6" />{{ name }}
      </Button>
    </div>

    <!-- Its place is kept, so the loads below never move under the finger. -->
    <div role="group" aria-labelledby="expected-title" :class="['flex flex-col gap-1', product.status !== 'reworking' && 'invisible']">
      <h4 id="expected-title" class="text-lg leading-tight font-semibold">Quanti ne stai rifacendo? <span class="font-normal">Facoltativo</span></h4>
      <div class="flex flex-wrap gap-2">
        <Button
          type="button"
          :variant="product.expected === null ? 'secondary' : 'outline'"
          :class="['min-h-14 touch-manipulation border-2 px-3', product.expected === null ? 'border-foreground' : 'border-input']"
          :aria-pressed="product.expected === null"
          :aria-disabled="blocked || undefined"
          @click="expect($event, null)"
        >
          Non so
        </Button>
        <Button
          v-for="quantity in QUANTITIES"
          :key="quantity"
          type="button"
          :variant="product.expected === quantity ? 'secondary' : 'outline'"
          :class="['min-h-14 min-w-14 touch-manipulation border-2 px-2 text-xl tabular-nums', product.expected === quantity ? 'border-foreground' : 'border-input']"
          :aria-pressed="product.expected === quantity"
          :aria-label="`Previsti ${quantity}`"
          :aria-disabled="blocked || undefined"
          @click="expect($event, quantity)"
        >
          {{ quantity }}
        </Button>
        <QuantityField ref="otherExpected" label="Altra quantità prevista" action="Imposta" :disabled="blocked" @save="expectOther" />
      </div>
    </div>

    <div role="group" aria-labelledby="load-title" class="flex flex-col gap-1 rounded-xl bg-muted p-3">
      <h4 id="load-title" class="text-lg leading-tight font-semibold">Pezzi pronti da caricare</h4>
      <div class="flex flex-wrap gap-2">
        <Button
          v-for="quantity in QUANTITIES"
          :key="quantity"
          type="button"
          size="lg"
          class="min-w-18 touch-manipulation px-3 text-2xl tabular-nums"
          :aria-label="`Carica ${quantity}`"
          :aria-disabled="blocked || undefined"
          @click="load($event, quantity)"
        >
          +{{ quantity }}
        </Button>
        <QuantityField ref="otherLoad" label="Altra quantità da caricare" action="Carica" :disabled="blocked" @save="load" />
      </div>
      <!-- As tall whatever it says. -->
      <p v-if="slow" role="alert" class="min-h-13 text-lg leading-6.5 font-semibold">Sto ancora salvando: aspetta. Se non cambia nulla, chiudi l'app e riaprila, senza mai eliminarla.</p>
      <p v-else-if="failed" role="alert" class="min-h-13 text-lg leading-6.5 font-semibold text-destructive">Non salvato: riprova. Se succede ancora, chiudi l'app e riaprila, senza mai eliminarla.</p>
      <p v-else role="status" :class="['min-h-13 text-lg leading-6.5', message && 'font-semibold']">{{ message || help }}</p>
    </div>

    <div v-if="loads && loads.length > 0">
      <h4 id="loads-title" class="text-lg leading-tight font-semibold">Ultimi carichi</h4>
      <ul aria-labelledby="loads-title" class="divide-y">
        <li v-for="item in loads.slice(0, shownLoads)" :key="item.id" class="flex min-h-14 items-center gap-3 py-1">
          <span class="shrink-0 tabular-nums">{{ formatSyncTime(item.at, Date.now()) }}</span>
          <strong class="text-xl tabular-nums">+{{ item.actual }}</strong>
          <span v-if="item.actual !== item.quantity" class="min-w-0 text-base leading-tight">{{ item.actual === 0 ? 'tolto tutto' : 'corretto' }}, era +{{ item.quantity }}</span>
          <Button
            v-if="item.actual > 0"
            type="button"
            variant="outline"
            class="ml-auto touch-manipulation px-3"
            :aria-disabled="blocked || undefined"
            @click="openCorrection($event, item)"
          >
            Correggi<span class="sr-only"> il carico di {{ item.actual }}, {{ formatSyncTime(item.at, Date.now()) }}</span>
          </Button>
        </li>
      </ul>
      <Button v-if="loads.length > shownLoads" type="button" variant="outline" class="mt-1 w-full" @click="shownLoads += LOADS">Mostra i precedenti</Button>
    </div>

    <CorrectLoad :load="correcting" :product="product" @correct="correct" @close="closeCorrection" />
  </section>
</template>
