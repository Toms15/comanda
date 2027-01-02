<script setup lang="ts">
import { computed, nextTick, provide, ref, shallowRef, useTemplateRef, watch, type ComputedRef } from 'vue'
import { Button } from '@/components/ui/button'
import AreaLayout from '../components/AreaLayout.vue'
import CloseEvening from '../components/CloseEvening.vue'
import CloseMissingEvening from '../components/CloseMissingEvening.vue'
import OpenEvening from '../components/OpenEvening.vue'
import OperatorPresence from '../components/OperatorPresence.vue'
import OrderEntry from '../components/OrderEntry.vue'
import OrderList from '../components/OrderList.vue'
import OrderQr from '../components/OrderQr.vue'
import ScanStock from '../components/ScanStock.vue'
import SeatPanel from '../components/SeatPanel.vue'
import StorageProblem from '../components/StorageProblem.vue'
import SyncStatusBar from '../components/SyncStatusBar.vue'
import ToVerifyCount from '../components/ToVerifyCount.vue'
import { useSeat } from '../at-work'
import { qrOffersKey, useLocalStore, useSync } from '../injection'
import { useLasting } from '../lasting'
import { useLive } from '../live'
import type { Evening } from '../local-store'
import type { Order } from '../merge'
import { useScreenOn } from '../on-duty'
import { useQrOffers } from '../qr-offers'
import { useSettling } from '../settling'

/** A device that is connected sends its evening at once. */
const MISSING_MS = 60_000
/** When the network is back for both, the other one may take a while to try again. */
const BACK_MS = 20_000

const store = useLocalStore()
const evening = useLive(store.evening)
const closedEvening = useLive(store.closedEvening)
const { seat, lost, away, turn } = useSeat()
const orders = useLive(store.trackedOrders)
const sync = useSync()
const offers = useQrOffers({ orders, ...sync, pass: (ids) => void store.passCancels(ids).catch((error: unknown) => console.error('Cancellations not passed', error)) })
/** The order whose QR is asked for. */
const showing = ref<string | null>(null)
/** What the operator has said about the stock, from their screen. */
const scanning = ref(false)
provide(qrOffersKey, { ...offers, show: (orderId) => (showing.value = orderId) })
// Also with the evening closed: the camera needs the screen.
useScreenOn(() => showing.value !== null || scanning.value || (away.value ? false : evening.value === undefined ? undefined : evening.value !== null))
const toVerify = useLive(store.toVerify)
const entry = useTemplateRef<InstanceType<typeof OrderEntry>>('entry')

const listing = ref(false)
const selling = computed(() => !listing.value)
/** Where the page of a small screen was. */
let scrolled = 0

async function show(list: boolean) {
  if (listing.value === list) return
  // Closes the keyboard, which belongs to the screen that is left. The button that was pressed keeps the focus.
  if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur()
  if (list) scrolled = window.scrollY
  listing.value = list
  await nextTick()
  window.scrollTo({ top: list ? 0 : scrolled })
}

/**
 * Another device may close the evening at any moment. An order already started stays as it is, hidden until there is an evening
 * again, and the last one confirmed stays on the screen until the cashier has done with it.
 */
const last = shallowRef<Evening>()
watch(evening, (now) => now && (last.value = now), { immediate: true, flush: 'sync' })
const working: ComputedRef<Evening | undefined> = computed(() => evening.value ?? (evening.value === null && (entry.value?.inProgress || entry.value?.showing) ? last.value : undefined))

/** Whether an evening has to be opened. The whole screen changes: a second tap must not press what has come under it. */
const opening = computed(() => !away.value && evening.value !== undefined && !evening.value && !entry.value?.showing)
/** Another device is at work, or this one has still to receive everything. First the last order is done with: its change may not have been given yet. */
const stopped = computed(() => away.value && !entry.value?.showing)
watch(lost, (now) => {
  if (!now) return
  closing.value = null
  closingMissing.value = false
  showing.value = null
  void show(false)
})
// Nothing can be taken in any more.
watch(away, (now) => now && (scanning.value = false))
/**
 * An evening of which only the orders have arrived. Its opening may be on its way, before those orders in the queue of the device
 * that has it: so it has to be missing for a while, and the server answering. Without the network nobody can tell.
 */
const missing = useLive(store.missingEvening)
const late = useLasting(() => !!missing.value && !away.value, MISSING_MS)
const online = useLasting(() => sync.status.value === 'online', BACK_MS)
const overdue = computed(() => late.value && online.value)
const closingMissing = ref(false)
const turns = ref(0)
watch([opening, turn], () => turns.value++)
const settling = useSettling(() => turns.value > 0, () => turns.value, 700)

/** The evening the cashier is asked about: the window goes on speaking of it until it has an answer. */
const closing = ref<string | null>(null)
function leave() {
  closing.value = null
  entry.value?.next()
  void show(false)
}
function sell() {
  closing.value = null
  void show(false)
}

/** With a new slip: the products and the name are already there, still to be confirmed. */
function redo(order: Order) {
  scrolled = 0
  entry.value?.redo(order)
  void show(false)
}
</script>

<template>
  <AreaLayout title="Cassa" fill crowded>
    <template #title>
      <div class="flex shrink-0 items-center gap-1">
        <h1 class="sr-only">Cassa</h1>
        <!-- Two buttons and not one: a second tap changes nothing. -->
        <Button
          v-for="list in [false, true]"
          :key="String(list)"
          type="button"
          :variant="listing === list ? 'default' : 'outline'"
          class="relative touch-manipulation px-3 max-sm:px-2 max-sm:text-base"
          :aria-pressed="listing === list"
          :disabled="lost"
          @click="show(list)"
        >
          {{ list ? 'Ordini' : 'Vendita' }}
          <ToVerifyCount v-if="list" class="max-lg:-top-1.5" :count="toVerify?.length ?? 0" />
        </Button>
      </div>
    </template>
    <template #status>
      <SyncStatusBar class="lg:order-2 lg:min-w-0 lg:border-0 lg:p-0"><OperatorPresence :serving="!!evening && !away" :away="stopped" /></SyncStatusBar>
    </template>
    <OrderList
      v-if="listing"
      :evening-id="evening?.id ?? closedEvening?.id"
      :serving="!!evening"
      :selling="entry?.inProgress ?? true"
      :missing="overdue"
      :scannable="!away"
      @scan="scanning = true"
      @close-missing="closingMissing = true"
      @redo="redo"
      @close-evening="closing = evening?.id ?? null"
    />
    <SeatPanel v-if="stopped && selling" role="cashier" :seat="seat ?? null" :draft="entry?.draft" />
    <!-- Only hidden, so that whatever has been started is found as it was. -->
    <div v-show="selling && !stopped" class="contents" :inert="settling">
      <div v-if="working" v-show="evening || entry?.showing" class="contents">
        <OrderEntry ref="entry" :evening="working" :active="selling && !!evening && !stopped" :serving="!!evening && !away" />
      </div>
      <template v-if="opening">
        <OpenEvening :waiting="entry?.inProgress ?? false" />
        <!-- Below, so that nothing moves when it comes. -->
        <div v-if="overdue" class="mx-auto mb-6 flex w-full max-w-lg flex-col gap-3 rounded-xl border-2 border-foreground bg-note p-4">
          <p role="status"><strong class="block">C'è una serata da chiudere.</strong> È stata aperta su un altro dispositivo, che non l'ha mai detto al server. Finché non è chiusa non si possono contare le scorte.</p>
          <Button type="button" variant="outline" size="lg" class="touch-manipulation" @click="closingMissing = true">Serata da chiudere…</Button>
        </div>
      </template>
      <StorageProblem v-else-if="!evening && !working && !stopped" />
    </div>
    <OrderQr v-if="showing && orders" :order-id="showing" :orders="orders" @close="showing = null" />
    <ScanStock v-model:open="scanning" />
    <CloseMissingEvening v-if="closingMissing" @close="closingMissing = false" />
    <CloseEvening
      v-if="closing"
      :evening-id="closing"
      :current="evening?.id"
      :selling="entry?.inProgress ?? false"
      :change="entry?.giving ?? false"
      @close="closing = null"
      @closed="leave"
      @sell="sell"
    />
  </AreaLayout>
</template>
