<script setup lang="ts">
import { computed, ref } from 'vue'
import { Ban, ChevronLeft, ChevronRight, CircleCheck, CircleQuestionMark } from '@lucide/vue'
import { Button } from '@/components/ui/button'
import type { TrackedOrder } from '../delivery'
import { cancelQrs, orderQrs } from '../exchange-qr'
import { useLocalStore, useOffers } from '../injection'
import { useLive } from '../live'
import { useSaving } from '../saving'
import QrWindow from './QrWindow.vue'
import SavingProblem from './SavingProblem.vue'

/**
 * The QR of an order, for the operator's camera, or that of its cancellation as soon as it is cancelled: nobody has to read the order any
 * more. If it is one of those waiting, the others are one tap away. Which ones they are is decided when the window opens: whatever arrives
 * meanwhile changes only what is said of them.
 */
const props = defineProps<{ orderId: string; orders: TrackedOrder[] }>()
const emit = defineEmits<{ close: [] }>()
const store = useLocalStore()
const { waiting } = useOffers()

const ids = waiting.value.some(({ id }) => id === props.orderId) ? waiting.value.map(({ id }) => id) : [props.orderId]
const index = ref(ids.indexOf(props.orderId))
const order = computed(() => props.orders.find(({ id }) => id === ids[index.value]))
const cancelled = computed(() => !!order.value?.cancellation)
const type = computed(() => (cancelled.value ? 'cancel' : 'order'))
const wasReceived = new Set(props.orders.filter(({ delivery }) => delivery === 'received').map(({ id }) => id))
const wasPassed = new Set(props.orders.filter(({ cancellation, cancelToPass }) => cancellation && !cancelToPass).map(({ id }) => id))

const operations = useLive(async () => new Map(await Promise.all(ids.map(async (id) => [id, await store.forQr(id)] as const))))
const codes = computed(() => {
  const made = operations.value?.get(ids[index.value]!)
  if (!made) return []
  // For an instant the order may be known to be cancelled and the operation not read yet.
  if (cancelled.value) return made.cancel ? cancelQrs(made.cancel, made.create.data) : []
  return orderQrs(made.create)
})

const note = computed(() => {
  const now = order.value
  if (now?.cancellation) {
    if (now.status === 'delivered') return { icon: CircleQuestionMark, text: "L'operatore l'ha già consegnato: il QR non serve più." }
    // Not that they have seen it: nobody says so.
    if (!now.cancelToPass && !wasPassed.has(now.id)) return { icon: CircleQuestionMark, text: "L'operatore si è collegato dopo l'annullamento: di solito gli arriva da solo." }
    return { icon: CircleQuestionMark, text: "Da qui non si sa se ha già iniziato, né se il QR è stato letto: chiedilo all'operatore." }
  }
  if (now?.delivery === 'received' && !wasReceived.has(now.id)) return { icon: CircleCheck, text: "L'operatore l'ha ricevuto: il QR non serve più." }
  return { icon: CircleQuestionMark, text: "Da qui non si sa se è stato letto: chiedilo all'operatore." }
})

const go = (to: number) => (index.value = (to + ids.length) % ids.length)
/** The next one that still has to be shown, or else there is nothing left to do here. */
const nextToShow = computed(() => {
  const others = ids.map((_, step) => (index.value + 1 + step) % ids.length).slice(0, -1)
  return others.find((other) => waiting.value.some(({ id, qrShown }) => id === ids[other] && !qrShown))
})

const { busy, slow, failed, save } = useSaving()
async function done() {
  const id = ids[index.value]!
  const next = nextToShow.value
  const shown = type.value
  await save(() => store.markQrShown(id, shown))
  if (failed.value) return
  if (next === undefined) emit('close')
  else go(next)
}
</script>

<template>
  <QrWindow
    v-if="order"
    :codes="codes"
    :label="`${cancelled ? 'QR di annullamento' : 'QR'} dell'ordine n. ${order.number}`"
    :subject="`${order.id} ${type}`"
    :done="nextToShow === undefined ? 'Fatto' : 'Fatto, prossimo ordine'"
    :busy="busy"
    @done="done"
    @close="emit('close')"
  >
    <template #title>
      <!-- Not to be taken for the order: whoever holds the device reads it aloud. -->
      <span v-if="cancelled" class="mb-2 flex items-center gap-2 rounded-md bg-destructive px-3 py-1.5 text-2xl leading-tight text-white max-sm:mb-1 max-sm:py-1 max-sm:text-xl lg:gap-1.5 lg:px-2 lg:text-xl"><Ban aria-hidden="true" class="size-7 shrink-0 lg:size-6" />Annullamento</span>
      <span class="block text-5xl leading-none tabular-nums max-sm:text-4xl">n. {{ order.number }}</span>
      {{ ' ' }}<span class="mt-1 block text-2xl leading-tight max-sm:text-xl">{{ order.customer }}</span>
    </template>
    <p class="leading-snug max-sm:text-base">L'operatore tocca <strong>«Scansiona QR»</strong> e inquadra questo codice. Se non si legge, alza la luminosità dello schermo.</p>
    <p role="status" class="flex min-h-14 items-center gap-2 leading-snug font-semibold max-sm:min-h-11 max-sm:text-base">
      <component :is="note.icon" aria-hidden="true" class="size-6 shrink-0" />{{ note.text }}
    </p>
    <SavingProblem :slow="slow" :failed="failed" />
    <template #others>
      <div v-if="ids.length > 1" role="group" aria-label="Ordini in attesa" class="flex items-center justify-between gap-2">
        <Button type="button" variant="outline" size="icon" class="touch-manipulation" aria-label="Ordine precedente" @click="go(index - 1)"><ChevronLeft aria-hidden="true" /></Button>
        <span class="text-base font-semibold tabular-nums">Ordine {{ index + 1 }} di {{ ids.length }} in attesa</span>
        <Button type="button" variant="outline" size="icon" class="touch-manipulation" aria-label="Ordine successivo" @click="go(index + 1)"><ChevronRight aria-hidden="true" /></Button>
      </div>
    </template>
  </QrWindow>
</template>
