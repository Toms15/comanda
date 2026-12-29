<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { Undo2 } from '@lucide/vue'
import { Button } from '@/components/ui/button'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { useLocalStore, useSync } from '../injection'
import { useLive } from '../live'
import type { Order } from '../merge'
import { useMinute } from '../minute'
import type { OrderStatus } from '../operations'
import { toPrepare, waitingText } from '../preparation'
import { STATUS_TEXT } from '../status-text'
import { createSteady, hasMoved } from '../steady'
import { formatSyncTime } from '../sync-text'
import OrderColumn from './OrderColumn.vue'
import StorageProblem from './StorageProblem.vue'
import ToPrepare from './ToPrepare.vue'

/** Delivered orders on the screen at first, and added each time: there can be hundreds. */
const DELIVERED = 30
const OPEN = ['new', 'preparing', 'ready'] as const

const store = useLocalStore()
const sync = useSync()
const orders = useLive(store.orders)
const lastMove = useLive(store.lastMove)
const now = useMinute()

/** On a large screen the open orders are all in sight, side by side. On a small one there is room for one thing at a time. */
const view = ref<OrderStatus | 'totals'>('new')
const shownDelivered = ref(DELIVERED)

const byStatus = computed(() => {
  const lists: Record<OrderStatus, Order[]> = { new: [], preparing: [], ready: [], delivered: [] }
  for (const order of orders.value ?? []) lists[order.status].push(order)
  // The last delivered first: that is where a mistake is looked for.
  lists.delivered.sort((a, b) => b.statusAt! - a.statusAt!)
  return lists
})
const totals = computed(() => toPrepare(orders.value ?? []))
const waiting = (order: Order) => waitingText(order, now.value)
const deliveredAt = (order: Order) => formatSyncTime(order.statusAt!, now.value)

const steady = createSteady()
// What moves under the finger may also come from another device, or from a cashier who was offline.
watch([byStatus, view], ([lists, shown], [before, shownBefore]) => {
  const ids = (list: Order[]) => list.map(({ id }) => id)
  const statuses = Object.keys(lists) as OrderStatus[]
  if (shown !== shownBefore || statuses.some((status) => hasMoved(ids(before[status]), ids(lists[status])))) steady.moved()
})

const problem = ref(false)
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

async function save(change: () => Promise<void>) {
  problem.value = false
  try {
    await change()
    sync.now()
    return true
  } catch (error) {
    console.error('Order not moved', error)
    problem.value = true
    toFocus = null
    return false
  }
}

async function move(event: MouseEvent, order: Order, to: OrderStatus) {
  if (!steady.ready()) return
  if (event.detail === 0) toFocus = { id: order.id, from: order.status }
  if (await save(() => store.moveOrder(order.id, order.status, to))) {
    undone.value = ''
    announcement.value = `Ordine ${order.number}: ${STATUS_TEXT[to].name}`
  }
}

async function undo() {
  const last = lastMove.value
  if (!last) return
  if (await save(() => store.undoMove(last.id))) {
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
  <Empty v-else-if="orders.length === 0">
    <EmptyHeader>
      <EmptyTitle>Nessun ordine</EmptyTitle>
      <EmptyDescription>Gli ordini confermati dalla cassa arrivano qui da soli.</EmptyDescription>
    </EmptyHeader>
  </Empty>
  <section
    v-else
    aria-labelledby="orders-title"
    class="mb-4 flex flex-col gap-3 lg:mb-0 lg:grid lg:min-h-0 lg:grow lg:grid-cols-[auto_1fr] lg:grid-rows-[auto_minmax(0,1fr)]"
    @pointerdown.capture="steady.touched"
  >
    <h2 id="orders-title" class="sr-only">Ordini</h2>

    <div role="group" aria-label="Quali ordini" class="sticky top-0 z-10 -mx-6 -mt-3 grid grid-cols-3 gap-2 bg-background px-6 pt-[max(0.75rem,env(safe-area-inset-top))] pb-3 lg:static lg:m-0 lg:flex lg:p-0">
      <Button
        type="button"
        :variant="view === 'delivered' ? 'outline' : 'default'"
        class="hidden min-h-14 w-32 touch-manipulation lg:inline-flex"
        :aria-pressed="view !== 'delivered'"
        @click="show('new')"
      >
        In corso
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
        <span class="text-xl leading-none tabular-nums">{{ byStatus[status].length }}</span>
        {{ status === 'preparing' ? 'In prepar.' : STATUS_TEXT[status].list }}
      </Button>
      <Button
        type="button"
        :variant="view === 'totals' ? 'default' : 'outline'"
        class="min-h-14 min-w-0 touch-manipulation px-1 text-base lg:hidden"
        :aria-pressed="view === 'totals'"
        @click="show('totals')"
      >
        Da preparare
      </Button>
      <Button
        type="button"
        :variant="view === 'delivered' ? 'default' : 'outline'"
        class="col-span-2 min-h-14 touch-manipulation px-3 max-lg:text-base lg:w-48"
        :aria-pressed="view === 'delivered'"
        @click="show('delivered')"
      >
        Consegnati <span class="tabular-nums">{{ byStatus.delivered.length }}</span>
      </Button>
    </div>

    <!-- Always as tall, whatever it says. On a small screen at the bottom, always at hand. -->
    <div class="sticky bottom-0 z-10 order-last -mx-6 flex items-center gap-x-4 border-t bg-background px-6 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] lg:static lg:order-none lg:m-0 lg:h-14 lg:justify-end lg:border-0 lg:p-0">
      <p v-if="problem" role="alert" class="line-clamp-3 min-w-0 grow text-base leading-5 font-semibold text-destructive lg:text-right">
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
      <Button type="button" variant="outline" class="min-h-14 w-30 shrink-0 touch-manipulation border-2 whitespace-normal sm:w-auto" :disabled="!lastMove" @click="undo">
        <Undo2 aria-hidden="true" class="size-6 max-sm:hidden" />
        <span class="max-sm:text-base max-sm:leading-tight">Annulla ultima azione</span>
      </Button>
    </div>
    <p role="status" class="sr-only">{{ announcement }}</p>

    <OrderColumn
      v-if="view === 'delivered'"
      status="delivered"
      :orders="byStatus.delivered.slice(0, shownDelivered)"
      :count="byStatus.delivered.length"
      :time-of="deliveredAt"
      wide
      class="lg:col-span-2"
      @move="move"
    >
      <Button v-if="byStatus.delivered.length > shownDelivered" type="button" variant="outline" class="my-2 w-full" @click="shownDelivered += DELIVERED">
        Mostra i precedenti
      </Button>
    </OrderColumn>
    <div v-else class="lg:col-span-2 lg:grid lg:min-h-0 lg:grid-cols-[11.5rem_repeat(3,minmax(0,1fr))] lg:gap-3">
      <ToPrepare :products="totals" :class="view !== 'totals' && 'max-lg:hidden'" />
      <OrderColumn
        v-for="status in OPEN"
        :key="status"
        :status="status"
        :orders="byStatus[status]"
        :count="byStatus[status].length"
        :time-of="waiting"
        :class="view !== status && 'max-lg:hidden'"
        @move="move"
      />
    </div>
  </section>
</template>
