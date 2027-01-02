<script setup lang="ts">
import { computed, ref } from 'vue'
import { ChevronLeft, ChevronRight, CircleCheck, CircleQuestionMark } from '@lucide/vue'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import type { TrackedOrder } from '../delivery'
import { useLocalStore, useOffers } from '../injection'
import { useLive } from '../live'
import type { OrderCreate } from '../operations'
import { orderQrs } from '../order-qr'
import { useSaving } from '../saving'
import { useSettling } from '../settling'
import QrCode from './QrCode.vue'
import SavingProblem from './SavingProblem.vue'

/**
 * The QR of an order, for the operator's camera. If the order is one of those waiting, the others are one tap away. Which ones they
 * are is decided when the window opens: whatever arrives meanwhile changes only what is said of them.
 */
const props = defineProps<{ orderId: string; orders: TrackedOrder[] }>()
const emit = defineEmits<{ close: [] }>()
const store = useLocalStore()
const { waiting } = useOffers()

const ids = waiting.value.some(({ id }) => id === props.orderId) ? waiting.value.map(({ id }) => id) : [props.orderId]
const index = ref(ids.indexOf(props.orderId))
const order = computed(() => props.orders.find(({ id }) => id === ids[index.value]))
const wasReceived = new Set(props.orders.filter(({ delivery }) => delivery === 'received').map(({ id }) => id))

const creations = useLive(async () => new Map((await Promise.all(ids.map(store.orderCreate))).flatMap((create) => (create ? [[create.id, create] as [string, OrderCreate]] : []))))
const codes = computed(() => {
  const create = creations.value?.get(ids[index.value]!)
  return create ? orderQrs(create) : []
})
const part = ref(0)
const isLastPart = computed(() => part.value >= codes.value.length - 1)

const note = computed(() => {
  if (order.value?.cancellation) return { icon: CircleQuestionMark, text: 'Questo ordine è stato annullato: non farlo leggere.' }
  if (order.value?.delivery === 'received' && !wasReceived.has(order.value.id)) return { icon: CircleCheck, text: "L'operatore l'ha ricevuto: il QR non serve più." }
  return { icon: CircleQuestionMark, text: "Da qui non si sa se è stato letto: chiedilo all'operatore." }
})

function go(to: number) {
  index.value = (to + ids.length) % ids.length
  part.value = 0
}
/** The next one that still has to be shown, or else there is nothing left to do here. */
const nextToShow = computed(() => {
  const others = ids.map((_, step) => (index.value + 1 + step) % ids.length).slice(0, -1)
  return others.find((other) => waiting.value.some(({ id, qrShown }) => id === ids[other] && !qrShown))
})

const { busy, slow, failed, save } = useSaving()
async function done() {
  if (!isLastPart.value) return void part.value++
  const id = ids[index.value]!
  const next = nextToShow.value
  await save(() => store.markQrShown(id))
  if (failed.value) return
  if (next === undefined) emit('close')
  else go(next)
}
// The same button goes on to the next QR: a nervous finger must not skip one.
const settling = useSettling(() => true, () => `${index.value} ${part.value}`)
</script>

<template>
  <Dialog open @update:open="emit('close')">
    <DialogContent
      v-if="order"
      :aria-describedby="undefined"
      class="flex h-[calc(100dvh-1rem)] max-h-none max-w-[calc(100%-1rem)] flex-col gap-3 p-4 max-sm:gap-2 max-sm:p-3 sm:max-w-[calc(100%-1rem)] lg:grid lg:grid-cols-[minmax(0,1fr)_19rem] lg:grid-rows-[auto_minmax(0,1fr)] lg:gap-x-5"
      @interact-outside.prevent
    >
      <DialogHeader class="pr-14 text-left lg:col-start-2">
        <DialogTitle class="wrap-anywhere">
          <span class="block text-5xl leading-none tabular-nums max-sm:text-4xl">n. {{ order.number }}</span>
          {{ ' ' }}<span class="mt-1 block text-2xl leading-tight max-sm:text-xl">{{ order.customer }}</span>
        </DialogTitle>
      </DialogHeader>

      <!-- As large as the screen allows. -->
      <div class="relative min-h-0 grow lg:col-start-1 lg:row-span-2 lg:row-start-1">
        <QrCode v-if="codes[part]" :text="codes[part]!" :label="`QR dell'ordine n. ${order.number}${codes.length > 1 ? `, parte ${part + 1} di ${codes.length}` : ''}`" class="absolute inset-0 size-full" />
      </div>

      <div class="flex min-h-0 shrink-0 flex-col gap-3 max-sm:gap-2 lg:overflow-y-auto">
        <p class="leading-snug max-sm:text-base">L'operatore tocca <strong>«Scansiona QR»</strong> e inquadra questo codice. Se non si legge, alza la luminosità dello schermo.</p>
        <p role="status" class="flex min-h-14 items-center gap-2 leading-snug font-semibold max-sm:min-h-11 max-sm:text-base">
          <component :is="note.icon" aria-hidden="true" class="size-6 shrink-0" />{{ note.text }}
        </p>
        <SavingProblem :slow="slow" :failed="failed" />
        <div :inert="settling || busy" class="flex flex-col gap-3 max-sm:gap-2 lg:mt-auto">
          <p v-if="codes.length > 1" class="flex items-center justify-between gap-2 rounded-md border-2 border-foreground bg-note px-3 py-1 font-bold">
            QR {{ part + 1 }} di {{ codes.length }}: vanno letti tutti
            <Button type="button" variant="outline" size="icon" class="touch-manipulation" aria-label="QR precedente" :disabled="part === 0" @click="part--"><ChevronLeft aria-hidden="true" /></Button>
          </p>
          <Button type="button" size="lg" class="touch-manipulation" @click="done">
            {{ !isLastPart ? `Prossimo QR (${part + 2} di ${codes.length})` : nextToShow === undefined ? 'Fatto' : 'Fatto, prossimo ordine' }}
          </Button>
          <div v-if="ids.length > 1" role="group" aria-label="Ordini in attesa" class="flex items-center justify-between gap-2">
            <Button type="button" variant="outline" size="icon" class="touch-manipulation" aria-label="Ordine precedente" @click="go(index - 1)"><ChevronLeft aria-hidden="true" /></Button>
            <span class="text-base font-semibold tabular-nums">Ordine {{ index + 1 }} di {{ ids.length }} in attesa</span>
            <Button type="button" variant="outline" size="icon" class="touch-manipulation" aria-label="Ordine successivo" @click="go(index + 1)"><ChevronRight aria-hidden="true" /></Button>
          </div>
        </div>
      </div>
    </DialogContent>
  </Dialog>
</template>
