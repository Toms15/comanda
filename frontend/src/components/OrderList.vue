<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import { Hourglass, Info, ScanQrCode, Search, TriangleAlert, X } from '@lucide/vue'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { Input } from '@/components/ui/input'
import type { TrackedOrder } from '../delivery'
import { isToVerify } from '../cancellation'
import { useHiddenRows } from '../hidden-rows'
import { useLocalStore, useOffers, useSync } from '../injection'
import { useKeyboardArea } from '../keyboard-area'
import { useLasting } from '../lasting'
import { useLive } from '../live'
import { useMinute } from '../minute'
import { byUrgency, findOrders, ofEvening } from '../order-search'
import { stateOf } from '../status-text'
import { formatSyncTime, freshnessText } from '../sync-text'
import DeliveryLabel from './DeliveryLabel.vue'
import HiddenRows from './HiddenRows.vue'
import OrderDetail from './OrderDetail.vue'
import ScreenHelp from './ScreenHelp.vue'
import StorageProblem from './StorageProblem.vue'
import ToVerifyCount from './ToVerifyCount.vue'

/** On the screen at first, and added each time: there can be hundreds. */
const PAGE = 30
const SLOW_MS = 1000

/**
 * `eveningId`: the one in progress or, until another is opened, the last one closed. `serving`: it is in progress. `selling`: there is an
 * order in progress. `missing`: there is an evening to be closed whose opening has never arrived. `scannable`: this device is at work.
 */
const props = defineProps<{ eveningId: string | undefined; serving: boolean; selling: boolean; missing: boolean; scannable: boolean }>()
const emit = defineEmits<{ redo: [order: TrackedOrder]; closeEvening: []; closeMissing: []; scan: [] }>()
const store = useLocalStore()
const { status, operator } = useSync()
const orders = useLive(store.trackedOrders)
/** The device does not answer: an empty screen would look like no orders. */
const slow = useLasting(() => !orders.value, SLOW_MS)
const state = useLive(store.syncState)
const { waiting, toShow } = useOffers()
const offerOf = ({ id }: TrackedOrder) => (toShow.value.some((order) => order.id === id) ? 'to-show' : waiting.value.some((order) => order.id === id) ? 'shown' : null)
const now = useMinute()

const VIEWS = {
  open: { name: 'Aperti', list: 'Ordini aperti', none: 'Nessun ordine aperto.' },
  delivered: { name: 'Consegnati', list: 'Ordini consegnati', none: 'Nessun ordine consegnato in questa serata.' },
  cancelled: { name: 'Annullati', list: 'Ordini annullati', none: 'Nessun ordine annullato in questa serata.' },
}
const view = ref<keyof typeof VIEWS>('open')
const typed = ref('')
const searching = computed(() => typed.value.trim() !== '')
const shown = ref(PAGE)

const lists = computed(() => byUrgency(ofEvening(orders.value ?? [], props.eveningId)))
const found = computed(() => (searching.value ? findOrders([...lists.value.open, ...lists.value.cancelled.filter(isToVerify), ...lists.value.delivered, ...lists.value.cancelled.filter((order) => !isToVerify(order))], typed.value) : lists.value[view.value]))
const toVerify = computed(() => lists.value.cancelled.filter(isToVerify).length)
const visible = computed(() => found.value.slice(0, shown.value))
const freshness = computed(() => state.value && freshnessText(status.value, state.value.syncedAt, operator.value, now.value))

// Read aloud when a warning starts, ends or becomes another one, and not when the time in it moves on.
const announcement = ref('')
let warned = false
watch(
  () => freshness.value?.kind,
  (kind) => {
    // A short wait, which says nothing yet.
    if (!freshness.value || kind === 'waiting') return
    const { warn, text } = freshness.value
    if (warn || warned) announcement.value = text
    warned = warn
  },
)

const box = useTemplateRef<HTMLElement>('box')
const hidden = useHiddenRows(box, () => visible.value)
/** The keyboard covers the end of the list: it must still be possible to scroll up to it. */
const keyboard = useKeyboardArea()

async function fromTheTop() {
  shown.value = PAGE
  await nextTick()
  box.value?.scrollTo({ top: 0 })
  window.scrollTo({ top: 0 })
}
watch(typed, fromTheTop)
function show(next: typeof view.value) {
  view.value = next
  typed.value = ''
  void fromTheTop()
}
function clear() {
  typed.value = ''
  document.getElementById('order-search')?.focus()
}

/** Followed by its id, because its states go on changing while it is open. */
const chosen = ref<string>()
const reading = ref(false)
const screenHelp = ref(false)
const detail = computed(() => orders.value?.find(({ id }) => id === chosen.value))
function read(order: TrackedOrder) {
  chosen.value = order.id
  reading.value = true
}
</script>

<template>
  <template v-if="!orders">
    <StorageProblem />
    <Alert v-if="slow && status !== 'storage'" class="mb-6">
      <Hourglass aria-hidden="true" />
      <AlertDescription>
        Sto ancora leggendo gli ordini: aspetta. Se non cambia nulla, chiudi l'app e riaprila, senza mai eliminarla.
      </AlertDescription>
    </Alert>
  </template>
  <section v-else aria-labelledby="order-list-title" class="mb-4 flex flex-col gap-2 lg:mb-0 lg:min-h-0 lg:grow">
    <h2 id="order-list-title" class="sr-only">Ordini della serata</h2>
    <!-- Below the header, which stays in sight too. On a phone only the search does: there is no room for more. -->
    <div class="max-md:contents md:max-lg:sticky md:max-lg:top-under-header md:max-lg:z-10 md:max-lg:-mx-6 md:max-lg:-mt-3 md:max-lg:bg-background md:max-lg:px-6 md:max-lg:pt-3 md:max-lg:pb-1 md:flex md:gap-2">
      <div class="flex min-w-0 gap-2 max-md:sticky max-md:top-under-header max-md:z-10 max-md:-mx-6 max-md:-mt-3 max-md:bg-background max-md:px-6 max-md:py-2 md:grow">
        <div role="search" class="relative min-w-0 grow">
          <Search aria-hidden="true" class="pointer-events-none absolute top-4 left-4 size-6" />
          <Input
            id="order-search"
            v-model="typed"
            aria-label="Cerca un ordine per numero o nome"
            autocomplete="off"
            autocorrect="off"
            autocapitalize="off"
            spellcheck="false"
            enterkeyhint="search"
            placeholder="Numero o nome"
            class="h-14 px-13 text-xl"
            @keydown.enter="($event.target as HTMLElement).blur()"
          />
          <Button v-if="typed" type="button" variant="ghost" size="icon" class="absolute top-1 right-1 touch-manipulation" aria-label="Cancella la ricerca" @click="clear">
            <X aria-hidden="true" class="size-6" />
          </Button>
        </div>
        <!-- Of the operator's screen, for the stock. Only an icon where the search needs the room. -->
        <Button type="button" variant="outline" class="h-14 shrink-0 touch-manipulation px-3 max-lg:flex-col max-lg:gap-0 max-lg:text-sm max-lg:leading-tight" aria-haspopup="dialog" :disabled="!scannable" @click="emit('scan')">
          <ScanQrCode aria-hidden="true" class="size-6" /><span><span class="max-lg:sr-only">Scansiona </span>QR</span>
        </Button>
      </div>
      <div role="group" aria-label="Quali ordini" class="grid w-full shrink-0 grid-cols-3 gap-2 md:w-104 lg:w-114">
        <Button
          v-for="({ name }, key) in VIEWS"
          :key="key"
          type="button"
          :variant="!searching && view === key ? 'default' : 'outline'"
          class="relative min-h-14 min-w-0 touch-manipulation px-1 max-md:flex-col max-md:gap-0 max-md:text-base max-md:leading-tight"
          :aria-pressed="!searching && view === key"
          @click="show(key)"
        >
          {{ name }} <span class="tabular-nums">{{ lists[key].length }}</span>
          <ToVerifyCount v-if="key === 'cancelled'" class="max-md:-right-4" :count="toVerify" />
        </Button>
      </div>
    </div>

    <!-- As tall whatever it says, so the orders stay where they are. -->
    <p
      v-if="freshness"
      :class="['flex h-17 shrink-0 items-center gap-2 rounded-md px-2 text-base leading-5 max-[23rem]:h-22 md:h-8', freshness.warn && 'bg-note font-bold']"
    >
      <component :is="freshness.warn ? TriangleAlert : Info" aria-hidden="true" class="size-5 shrink-0" />{{ freshness.text }}
    </p>
    <p role="status" class="sr-only">{{ announcement }}</p>

    <div ref="box" class="relative -mx-1 grow px-1 lg:min-h-0 lg:basis-0 lg:overflow-y-auto" :style="keyboard && { paddingBottom: '50vh' }">
      <p v-if="searching && found.length > 0" role="status" class="sr-only">{{ found.length === 1 ? '1 ordine trovato' : `${found.length} ordini trovati` }}</p>
      <ol v-if="found.length > 0" :aria-label="searching ? 'Ordini trovati' : VIEWS[view].list" class="grid gap-2 py-1 lg:grid-cols-2">
        <li v-for="order in visible" :key="order.id" class="min-w-0">
          <button
            type="button"
            aria-haspopup="dialog"
            class="flex h-full w-full touch-manipulation flex-col justify-between gap-1.5 rounded-lg border-2 border-input bg-card px-3 py-2 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring active:bg-muted"
            @click="read(order)"
          >
            <span class="flex w-full items-baseline gap-3">
              <strong class="shrink-0 text-3xl leading-none tabular-nums"><span class="sr-only">Ordine </span>{{ order.number }}</strong>
              <span class="min-w-0 grow text-xl leading-tight font-semibold wrap-anywhere">{{ order.customer }}</span>
              <span class="shrink-0 text-right text-base leading-tight tabular-nums">
                {{ formatSyncTime(order.confirmedAt, now) }}
                <strong v-if="order.eveningId !== eveningId" class="block">altra serata</strong>
              </span>
            </span>
            <!-- One above the other where the longest do not fit, so a change moves nothing. -->
            <span class="flex w-full flex-col gap-x-4 gap-y-1 text-base leading-6 sm:flex-row sm:justify-between">
              <span v-if="isToVerify(order)" class="-my-0.5 flex items-center gap-1.5 self-start rounded-md border-2 border-foreground bg-note px-1.5 font-bold whitespace-nowrap">
                <TriangleAlert aria-hidden="true" class="size-5 shrink-0" />Da verificare
              </span>
              <span v-else :class="['flex items-center gap-1.5 font-bold whitespace-nowrap', order.cancellation && 'text-destructive']">
                <component :is="stateOf(order).icon" aria-hidden="true" class="size-5 shrink-0" />{{ stateOf(order).name }}
              </span>
              <DeliveryLabel :delivery="order.cancelDelivery ?? order.delivery" :offer="offerOf(order)" />
            </span>
          </button>
        </li>
      </ol>
      <Empty v-else-if="searching" class="py-6">
        <EmptyHeader>
          <EmptyTitle class="wrap-anywhere">Nessun ordine per «{{ typed.trim() }}»</EmptyTitle>
          <EmptyDescription>Prova con il solo numero del foglietto o con una parte del nome. Qui ci sono gli ordini di questa serata e quelli ancora aperti.</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button type="button" variant="outline" size="lg" class="touch-manipulation" @click="show(view)">Torna all'elenco</Button>
        </EmptyContent>
      </Empty>
      <p v-else class="py-4 text-xl text-muted-foreground">{{ VIEWS[view].none }}</p>
      <Button v-if="found.length > shown" type="button" variant="outline" class="my-2 w-full touch-manipulation" @click="shown += PAGE">
        Mostra altri ({{ found.length - shown }})
      </Button>
    </div>
    <div class="flex shrink-0 items-center gap-4 max-lg:flex-col lg:h-12">
      <HiddenRows v-bind="hidden" :words="['altro', 'altri']" class="min-w-0 grow max-lg:hidden" />
      <!-- At the left of the others, or below them: they stay where they are. -->
      <Button v-if="missing" type="button" variant="outline" class="touch-manipulation border-2 border-foreground bg-note px-3 max-lg:order-last max-lg:w-full" @click="emit('closeMissing')">Serata da chiudere…</Button>
      <!-- Here and not among what is used all the time: it is touched once in an evening. -->
      <Button v-if="serving" type="button" variant="outline" class="touch-manipulation max-lg:w-full" @click="emit('closeEvening')">Chiudi serata…</Button>
      <!-- Always within reach: before iPadOS 18.4 the installed app believes that the screen stays on, and it does not. -->
      <Button type="button" variant="outline" class="touch-manipulation max-lg:w-full" @click="screenHelp = true">Lo schermo si spegne?</Button>
      <!-- In the header there is no room for it. -->
      <Button as-child variant="outline" class="max-lg:hidden"><RouterLink to="/prova-qr">Prova lettura QR</RouterLink></Button>
    </div>

    <ScreenHelp v-model:open="screenHelp" />
    <OrderDetail :open="reading" :order="detail" :serving="serving" :selling="selling" @close="reading = false" @redo="(order) => emit('redo', order)" />
  </section>
</template>
