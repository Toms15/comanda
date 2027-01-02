<script setup lang="ts">
import { computed, nextTick, onScopeDispose, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { Boxes, ScanQrCode, Undo2 } from '@lucide/vue'
import { Button } from '@/components/ui/button'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { useLocalStore, useSound, useSync } from '../injection'
import { useLive } from '../live'
import type { UnknownCancelled } from '../local-store'
import type { Order } from '../merge'
import { isOpen } from '../open-orders'
import { isCovered } from '../open-windows'
import { useMinute } from '../minute'
import { useNewOrders } from '../new-orders'
import { useScreenOn, useVisible } from '../on-duty'
import type { OrderStatus } from '../operations'
import { createPassing } from '../passing'
import { toPrepare, waitingTime, type Time } from '../preparation'
import { STATUS_TEXT } from '../status-text'
import { createSteady, OWN_MOVE_MS, slidUnder, SURPRISE_MS, type Place } from '../steady'
import { formatSyncTime } from '../sync-text'
import { useUnseen } from '../unseen'
import CancelledAlarm from './CancelledAlarm.vue'
import NewOrderFrame from './NewOrderFrame.vue'
import NewOrderNotice from './NewOrderNotice.vue'
import OrderColumn from './OrderColumn.vue'
import ScanOrders from './ScanOrders.vue'
import ServiceButton from './ServiceButton.vue'
import StockDialog from './StockDialog.vue'
import StorageProblem from './StorageProblem.vue'
import ToPrepare from './ToPrepare.vue'
import UnknownCancelledDialog from './UnknownCancelled.vue'
import UnseenCount from './UnseenCount.vue'

/** Delivered orders on the screen at first, and added each time: there can be hundreds. */
const DELIVERED = 30
const SLOW_MS = 4000
/** A cancelled order that has just appeared under the finger, whether it was known or not, has to be read before its buttons can be pressed. */
const CANCELLED_MS = 1000
/** The second tap on what closes the stock, or the camera, must not press the order behind it. */
const SETTLE_MS = 500
const OPEN = ['new', 'preparing', 'ready'] as const

const emit = defineEmits<{ explain: [] }>()

const store = useLocalStore()
const sync = useSync()
const orders = useLive(store.orders)
const lastMove = useLive(store.lastMove)
const now = useMinute()

/** On a large screen the open orders are all in sight, side by side. On a small one there is room for one thing at a time. */
const view = ref<OrderStatus | 'totals'>('new')
const shownDelivered = ref(DELIVERED)

const needsLook = ({ cancellation }: Order) => !!cancellation && !cancellation.seen
const endedAt = ({ statusAt, cancellation }: Order) => Math.max(statusAt ?? 0, cancellation?.at ?? 0)
/** A cancelled order stays where it was, so whoever is preparing it finds out, until they say to have seen it: then it is over. */
const byStatus = computed(() => {
  const lists: Record<OrderStatus, Order[]> = { new: [], preparing: [], ready: [], delivered: [] }
  for (const order of orders.value ?? []) lists[order.cancellation?.seen ? 'delivered' : order.status].push(order)
  // The last ones first: that is where a mistake is looked for. Before them, what has still to be seen.
  lists.delivered.sort((a, b) => Number(needsLook(b)) - Number(needsLook(a)) || endedAt(b) - endedAt(a))
  return lists
})
/** Without those cancelled, which are no work. */
const openCount = (status: OrderStatus) => byStatus.value[status].filter(isOpen).length
const cancelled = computed(() => (orders.value ?? []).filter(needsLook).sort((a, b) => a.cancellation!.at - b.cancellation!.at))
const unknown = useLive(store.unknownCancelled)
/** Also those of which there is no card. */
const alarms = computed(() => [...(unknown.value ?? []), ...cancelled.value])
const reading = ref<string | null>(null)
const readingNow = computed(() => unknown.value?.find(({ id }) => id === reading.value))
const totals = computed(() => toPrepare(orders.value ?? []))
const waiting = (order: Order) => waitingTime(order, now.value)
const deliveredAt = (order: Order): Time => {
  const text = formatSyncTime(order.statusAt!, now.value)
  return { text, spoken: text }
}
const cardOf = (id: string) => document.getElementById(`order-${id}`)

const stockOpen = ref(false)
const scanning = ref(false)
const settling = ref(false)
watch([stockOpen, scanning], ([stock, scan]) => {
  if (stock || scan) return
  settling.value = true
  setTimeout(() => (settling.value = false), SETTLE_MS)
})
const toPass = useLive(store.stockToPass)
const follow = createPassing()
// Each answer of the server brings another contact, even when nothing has changed.
watch(sync.cashier, async (contact) => {
  if (contact.state === 'unknown' || contact.state === 'never') return
  try {
    const passed = follow((await store.stockToPass()).onServer, contact.ago)
    if (passed.length > 0) await store.passStock(passed)
  } catch (error) {
    console.error('Stock not passed', error)
  }
})
const visible = useVisible()
const sound = useSound()
const { shown: newOrders, turn } = useNewOrders({ orders, visible, tell: store.tellArrivals, play: sound.play, inService: () => sound.state.value === 'on' })
const { unseen, marked } = useUnseen({
  orders,
  cardOf,
  drawn: () => view.value,
  covered: () => isCovered.value || !visible.value,
  see: store.seeArrivals,
})
/** Read aloud once: as text, a new order that joins the others is read with them. */
const arrived = computed(() => {
  const list = newOrders.value
  if (list.length === 1) return `Nuovo ordine: n. ${list[0]!.number}, ${list[0]!.customer}`
  return list.length === 0 ? '' : `${list.length} nuovi ordini: ${list.map(({ number }) => `n. ${number}`).join(', ')}`
})

const evening = useLive(store.evening)
// Somebody may still be waiting after the closing, and who starts before the opening has to hear the first order.
useScreenOn(() => {
  if (scanning.value || stockOpen.value || sound.state.value !== 'off' || evening.value || orders.value?.some(isOpen)) return true
  return evening.value === undefined || orders.value === undefined ? undefined : false
})

const board = useTemplateRef<HTMLElement>('board')
const steady = createSteady()
/** They look blocked for as long as they are. */
const blocked = shallowRef<ReadonlySet<string>>(new Set())
let release: ReturnType<typeof setTimeout> | undefined
function showBlocked() {
  clearTimeout(release)
  const { ids, next } = steady.blocked()
  blocked.value = ids
  if (ids.size > 0) release = setTimeout(showBlocked, Math.ceil(next))
}
onScopeDispose(() => clearTimeout(release))

/** Where the orders on the screen are. */
const places = () => {
  const cards = [...(board.value?.querySelectorAll<HTMLElement>('li[id^="order-"]') ?? [])].filter((card) => card.offsetParent)
  return new Map<string, Place>(cards.map((card) => [card.id.slice('order-'.length), card.getBoundingClientRect()]))
}
let before = new Map<string, Place>()
/** The order this operator is moving, and the status it leaves. */
let mine: { id: string; from: OrderStatus } | null = null
// What moves under the finger may also come from another device, or from a cashier who was offline.
watch(byStatus, () => (before = places()))
let knownCancelled = new Set<string>()
watch(
  byStatus,
  () => {
    const own = mine !== null && !byStatus.value[mine.from].some(({ id }) => id === mine!.id)
    if (own) mine = null
    const slid = slidUnder(before, places())
    steady.slid(slid, own ? OWN_MOVE_MS : SURPRISE_MS)
    const ids = cancelled.value.map(({ id }) => id)
    steady.slid(ids.filter((id) => !knownCancelled.has(id) || slid.includes(id)), CANCELLED_MS)
    knownCancelled = new Set(ids)
    showBlocked()
  },
  { flush: 'post' },
)
function touched(event: PointerEvent) {
  steady.touched((event.target as Element).closest('li[id^="order-"]')?.id.slice('order-'.length), event.timeStamp)
  showBlocked()
}

const problem = ref(false)
type Moving = { id: string; number: number }
/** Those the device is taking too long to save. Until it answers, nobody knows whether they are saved. */
const slow = shallowRef<Moving[]>([])
/** Read aloud, and shown in place of the last move once that has been undone. */
const undone = ref('')
const announcement = ref('')
/** Moved with the keyboard: the focus follows it, or it would be lost. */
let toFocus: { id: string; from: OrderStatus } | null = null

watch(
  orders,
  () => {
    if (!toFocus) return
    const card = document.getElementById(`order-${toFocus.id}`)
    // On a small screen it has gone to a list that is not shown.
    const target = card?.offsetParent ? card : document.getElementById(`${toFocus.from}-title`)
    target?.focus()
    toFocus = null
  },
  { flush: 'post' },
)

const unusable = computed(() => new Set([...blocked.value, ...slow.value.map(({ id }) => id)]))

async function save(order: Moving, change: () => Promise<void>) {
  problem.value = false
  const timer = setTimeout(() => (slow.value = [...slow.value, order]), SLOW_MS)
  try {
    await change()
    sync.now()
    return true
  } catch (error) {
    console.error('Order not moved', error)
    problem.value = true
    toFocus = null
    mine = null
    return false
  } finally {
    clearTimeout(timer)
    slow.value = slow.value.filter((other) => other !== order)
  }
}

async function move(event: MouseEvent, order: Order, to: OrderStatus) {
  const byTouch = event.detail !== 0
  if (!steady.ready(order.id, byTouch)) return
  mine = { id: order.id, from: order.status }
  if (!byTouch) toFocus = { id: order.id, from: order.status }
  const change = async () => {
    await store.moveOrder(order.id, order.status, to, !!order.cancellation)
    // To say so they must have seen it.
    if (order.cancellation) await store.seeCancellation(order.id)
  }
  if (await save({ id: order.id, number: order.number }, change)) {
    undone.value = ''
    announcement.value = `Ordine ${order.number}: ${STATUS_TEXT[to].name}`
  }
}

async function see(event: MouseEvent, order: Order) {
  const byTouch = event.detail !== 0
  if (!steady.ready(order.id, byTouch)) return
  mine = { id: order.id, from: order.status }
  if (!byTouch) toFocus = { id: order.id, from: order.status }
  if (await save({ id: order.id, number: order.number }, () => store.seeCancellation(order.id))) {
    announcement.value = `Ordine ${order.number}: annullamento visto`
  }
}

/** Brings the cancelled order in front of the operator, whichever list it is in. */
async function lookAt(order: Order | UnknownCancelled) {
  if (!('status' in order)) return void (reading.value = order.id)
  await show(order.status)
  const card = cardOf(order.id)
  card?.scrollIntoView({ block: 'center' })
  card?.focus({ preventScroll: true })
}

async function undo() {
  const last = lastMove.value
  if (!last) return
  mine = { id: last.orderId, from: last.to }
  if (await save({ id: last.orderId, number: last.number }, () => store.undoMove(last.id))) {
    undone.value = `Annullato: il n. ${last.number} è di nuovo in «${STATUS_TEXT[last.from].list}».`
    announcement.value = undone.value
  }
}

async function show(next: typeof view.value) {
  view.value = next
  shownDelivered.value = DELIVERED
  await nextTick()
  window.scrollTo({ top: 0 })
}
</script>

<template>
  <StorageProblem v-if="!orders" />
  <CancelledAlarm v-if="orders?.length === 0" :orders="alarms" class="mx-auto w-full max-w-lg" @show="lookAt" />
  <Empty v-if="orders?.length === 0">
    <EmptyHeader>
      <EmptyTitle>Nessun ordine</EmptyTitle>
      <EmptyDescription>Gli ordini confermati dalla cassa arrivano qui da soli.</EmptyDescription>
    </EmptyHeader>
    <EmptyContent>
      <Button type="button" variant="outline" class="min-h-14 touch-manipulation" @click="scanning = true"><ScanQrCode aria-hidden="true" />Scansiona QR</Button>
      <Button type="button" variant="outline" class="min-h-14 touch-manipulation" @click="stockOpen = true"><Boxes aria-hidden="true" />Scorte</Button>
      <ServiceButton class="h-14 max-lg:hidden" @explain="emit('explain')" />
    </EmptyContent>
  </Empty>
  <section
    v-else-if="orders"
    ref="board"
    :inert="settling"
    aria-labelledby="orders-title"
    class="mb-4 flex flex-col gap-3 lg:mb-0 lg:grid lg:min-h-0 lg:grow lg:grid-cols-[auto_minmax(0,1fr)] lg:grid-rows-[auto_minmax(0,1fr)]"
    @pointerdown.capture="touched"
  >
    <h2 id="orders-title" class="sr-only">Ordini</h2>

    <div role="group" aria-label="Quali ordini" class="sticky top-0 z-10 -mx-6 -mt-3 grid grid-cols-4 gap-2 bg-background px-6 pt-[max(0.75rem,env(safe-area-inset-top))] pb-3 lg:static lg:m-0 lg:flex lg:p-0">
      <Button
        type="button"
        :variant="view === 'delivered' ? 'outline' : 'default'"
        class="hidden min-h-14 w-32 touch-manipulation lg:inline-flex"
        :aria-pressed="view !== 'delivered'"
        @click="show('new')"
      >
        In corso <UnseenCount v-if="view === 'delivered'" :count="unseen.size" />
      </Button>
      <Button
        v-for="status in OPEN"
        :key="status"
        type="button"
        :variant="view === status ? 'default' : 'outline'"
        class="min-h-14 min-w-0 touch-manipulation flex-col gap-0 px-1 text-base leading-tight whitespace-normal lg:hidden"
        :aria-pressed="view === status"
        @click="show(status)"
      >
        <span class="flex items-center gap-1.5 text-xl leading-none tabular-nums">
          {{ openCount(status) }} <UnseenCount v-if="status === 'new'" :count="unseen.size" />
        </span>
        {{ status === 'preparing' ? 'In prepar.' : STATUS_TEXT[status].list }}
      </Button>
      <Button
        type="button"
        :variant="view === 'totals' ? 'default' : 'outline'"
        class="min-h-14 min-w-0 touch-manipulation px-1 text-base leading-5 whitespace-normal lg:hidden"
        :aria-pressed="view === 'totals'"
        @click="show('totals')"
      >
        Da preparare
      </Button>
      <Button
        type="button"
        :variant="view === 'delivered' ? 'default' : 'outline'"
        class="min-h-14 min-w-0 touch-manipulation px-1 max-lg:flex-col-reverse max-lg:gap-0 max-lg:text-base max-lg:leading-tight lg:w-38 lg:px-3 xl:w-44"
        :aria-pressed="view === 'delivered'"
        @click="show('delivered')"
      >
        Conclusi <span class="tabular-nums max-lg:text-xl max-lg:leading-none">{{ byStatus.delivered.length }}</span>
      </Button>
      <Button
        type="button"
        variant="outline"
        class="min-h-14 min-w-0 touch-manipulation px-1 max-lg:flex-col max-lg:gap-0 max-lg:text-base max-lg:leading-tight lg:px-4"
        aria-haspopup="dialog"
        @click="stockOpen = true"
      >
        <Boxes aria-hidden="true" />Scorte
      </Button>
      <!-- Without the network it is how the orders get here: never further than one tap. -->
      <Button type="button" variant="outline" class="min-h-14 min-w-0 touch-manipulation px-1 max-lg:col-span-2 max-lg:text-base lg:px-3 lg:leading-5 lg:whitespace-normal" aria-haspopup="dialog" @click="scanning = true">
        <ScanQrCode aria-hidden="true" class="size-6" /><span class="lg:w-20 lg:text-left">Scansiona QR</span>
      </Button>
    </div>

    <!-- Always as tall, whatever it says. On a small screen at the bottom, always at hand. -->
    <div class="sticky bottom-0 z-10 order-last -mx-6 border-t bg-background px-6 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] lg:static lg:order-none lg:m-0 lg:border-0 lg:p-0">
      <!-- Over the orders too, and moves none of them. -->
      <CancelledAlarm :orders="alarms" class="mb-2 lg:hidden" @show="lookAt" />
      <div class="flex items-end gap-4 lg:h-14 lg:items-center lg:justify-end">
        <!-- Taller than the rest on a phone: it grows upwards, over the orders, and moves none of them. -->
        <p v-if="slow.length > 0" role="alert" class="min-h-15 min-w-0 grow text-base leading-5 font-semibold lg:min-h-0 lg:text-right">
          Sto ancora salvando il n. {{ slow[0]!.number }}: aspetta. Se non cambia nulla, chiudi l'app e riaprila, senza mai eliminarla.
        </p>
        <p v-else-if="problem" role="alert" class="min-h-15 min-w-0 grow text-base leading-5 font-semibold text-destructive lg:min-h-0 lg:text-right">
          Non salvato: riprova. Se succede ancora, chiudi l'app e riaprila, senza mai eliminarla.
        </p>
        <p v-else class="h-15 min-w-0 grow text-base leading-5 lg:h-auto lg:text-right">
          <template v-if="lastMove">
            <strong class="block truncate">n. {{ lastMove.number }} {{ lastMove.customer }}</strong>
            <span class="block">
              ora «{{ STATUS_TEXT[lastMove.to].name }}», <span class="whitespace-nowrap">prima «{{ STATUS_TEXT[lastMove.from].name }}»</span>
            </span>
          </template>
          <template v-else>{{ undone }}</template>
        </p>
        <Button type="button" variant="outline" class="min-h-14 w-30 shrink-0 touch-manipulation border-2 whitespace-normal sm:w-auto lg:max-xl:w-46 lg:max-xl:px-3" :disabled="!lastMove || slow.length > 0" @click="undo">
          <Undo2 aria-hidden="true" class="size-6 max-sm:hidden" />
          <!-- On two lines on an iPad: the warnings beside it need the room. -->
          <span class="max-sm:text-base max-sm:leading-tight lg:max-xl:text-left lg:max-xl:leading-5">Annulla ultima azione</span>
        </Button>
      </div>
    </div>
    <p role="status" class="sr-only">{{ announcement }}</p>
    <p v-if="alarms.length > 0" role="alert" class="sr-only">Ordini annullati da guardare: {{ alarms.map(({ number }) => `n. ${number}`).join(', ') }}</p>

    <div class="lg:col-span-2 lg:grid lg:min-h-0 lg:grid-cols-[11.5rem_minmax(0,1fr)] lg:gap-3">
      <div :class="['flex min-w-0 flex-col gap-3 lg:min-h-0', view !== 'totals' && 'max-lg:hidden']">
        <ServiceButton class="h-14 lg:w-full max-lg:hidden" @explain="emit('explain')" />
        <!-- From here on only the alarm is to be pressed, so what is new comes below it and pushes down the rest. -->
        <CancelledAlarm :orders="alarms" class="max-lg:hidden" @show="lookAt" />
        <NewOrderNotice :orders="newOrders" class="max-lg:hidden" />
        <ToPrepare :products="totals" class="grow" />
      </div>
      <OrderColumn
        v-if="view === 'delivered'"
        status="delivered"
        title="Consegnati e annullati"
        :orders="byStatus.delivered.slice(0, shownDelivered)"
        :count="byStatus.delivered.length"
        :time-of="deliveredAt"
        :now="now"
        :blocked="unusable"
        wide
        @move="move"
        @seen="see"
      >
        <Button v-if="byStatus.delivered.length > shownDelivered" type="button" variant="outline" class="my-2 w-full" @click="shownDelivered += DELIVERED">
          Mostra i precedenti
        </Button>
      </OrderColumn>
      <div v-else class="lg:grid lg:min-h-0 lg:grid-cols-3 lg:gap-3">
        <OrderColumn
          v-for="status in OPEN"
          :key="status"
          :status="status"
          :orders="byStatus[status]"
          :count="openCount(status)"
          :time-of="waiting"
          :now="now"
          :blocked="unusable"
          :unseen="unseen.size"
          :marked="marked"
          :class="view !== status && 'max-lg:hidden'"
          @move="move"
          @seen="see"
        />
      </div>
    </div>
  </section>

  <p role="status" class="sr-only">{{ arrived }}</p>
  <NewOrderFrame v-if="newOrders.length > 0" :turn="turn" />
  <ScanOrders v-model:open="scanning" />
  <StockDialog v-model:open="stockOpen" :arrived="unseen.size" :cancelled="alarms.length" :to-pass="toPass?.operations ?? []" />
  <UnknownCancelledDialog v-if="readingNow" :order="readingNow" @close="reading = null" />
</template>
