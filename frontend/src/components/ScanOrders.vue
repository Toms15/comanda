<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { Camera, CircleAlert, CircleCheck, TriangleAlert } from '@lucide/vue'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useLocalStore, useSync } from '../injection'
import type { Scanned } from '../local-store'
import type { OrderCreate } from '../operations'
import { createOrderScan, type Begun, type Unreadable } from '../order-qr'
import { CAMERA_TEXT, useQrCamera } from '../qr-camera'
import { useSaving } from '../saving'
import { useSettling } from '../settling'
import { STATUS_TEXT } from '../status-text'
import CameraProblem from './CameraProblem.vue'
import SavingProblem from './SavingProblem.vue'

/** Takes in the orders from the cashier's screen, one after the other. The camera is on only while it looks for one. */
const open = defineModel<boolean>('open', { required: true })
const store = useLocalStore()
const sync = useSync()

const UNREADABLE: Record<Unreadable, { title: string; advice: string }> = {
  foreign: { title: 'Non è un ordine', advice: 'Questo QR non viene dalla cassa. Inquadra quello che la cassa apre con «Mostra QR».' },
  damaged: { title: 'QR non valido', advice: "Il contenuto è incompleto o rovinato: non ho salvato nulla. Chiedi alla cassa di mostrarlo di nuovo; se succede ancora, fatti dettare l'ordine." },
  newer: { title: 'QR di una versione più nuova', advice: "Questa app non lo conosce: non ho salvato nulla. Appena c'è rete tocca «Aggiorna ora»; intanto fatti dettare l'ordine." },
}

const scan = createOrderScan(() => performance.now())
/** Orders of which only some of the QRs have been read: nothing of them is saved. */
const begun = shallowRef<Begun[]>([])
const repeated = ref(false)
const outcome = shallowRef<Scanned | Unreadable | null>(null)
/** Read and not saved yet. */
let read: OrderCreate | null = null
const { busy, slow, failed, save } = useSaving()

const video = useTemplateRef<HTMLVideoElement>('video')
const { state, problem, start, stop } = useQrCamera(video, (text) => {
  const look = scan.look(text)
  repeated.value = look.state === 'repeated'
  if (look.state === 'nothing' || look.state === 'repeated') return false
  begun.value = scan.begun()
  if (look.state === 'piece') return false
  if (look.state === 'order') {
    read = look.order
    void keep()
  } else outcome.value = look.state
  return true
})

async function keep() {
  const order = read
  if (!order) return
  const saved = await save(() => store.importOrder(order))
  if (!saved) return
  read = null
  outcome.value = saved
  sync.now()
}

function next() {
  outcome.value = null
  read = null
  failed.value = false
  repeated.value = false
  scan.again()
  void start()
}

watch(open, async (now) => {
  if (!now) return stop()
  outcome.value = null
  // What is being saved goes on being so: the window tells how it ends.
  if (busy.value) return
  // Read but not saved: nobody has to frame it again.
  if (read) return keep()
  // The picture has to be in the page.
  await nextTick()
  if (open.value) next()
})

const look = computed(() => {
  const now = outcome.value
  if (now === null) return null
  if (typeof now === 'string') return { icon: CircleAlert, class: 'border-destructive', ...UNREADABLE[now], order: null }
  const { order, known } = now
  const title = known ? 'Già presente' : 'Importato'
  if (order.cancellation) return { icon: TriangleAlert, class: 'border-destructive', title: `${title}, ma è annullato`, advice: 'Non prepararlo.', order }
  const where = `È in «${STATUS_TEXT[order.status].list}».`
  return known
    ? { icon: TriangleAlert, class: 'border-foreground', title, advice: `Questo ordine c'era già: non ne ho aggiunto un altro. ${where}`, order }
    : { icon: CircleCheck, class: 'border-success', title, advice: where, order }
})
const pieces = new Intl.ListFormat('it')
const incomplete = computed(() => {
  const last = begun.value.at(-1)
  if (!last) return null
  const { missing, count } = last
  const which = missing.length === 1 ? `manca il QR ${missing[0]}` : `mancano i QR ${pieces.format(missing.map(String))}`
  const others = begun.value.length - 1
  return `Un ordine è diviso in ${count} QR: ${which}. Finché non li leggi tutti non è salvato.${others ? ` Ce ${others === 1 ? "n'è un altro incompleto" : `ne sono altri ${others} incompleti`}.` : ''}`
})
// The buttons change under the finger that has just turned on the camera.
const settling = useSettling(() => open.value, () => `${state.value === 'off'} ${look.value?.title}`)
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent :aria-describedby="undefined" class="flex max-h-[calc(100dvh-1rem)] flex-col gap-4 max-sm:max-w-[calc(100%-1rem)] max-sm:p-4 sm:max-w-2xl" @interact-outside.prevent>
      <DialogHeader class="text-left">
        <DialogTitle class="pr-12">Scansiona QR</DialogTitle>
      </DialogHeader>

      <!-- Always in the page: the camera needs it before it is visible. -->
      <div v-show="state !== 'off'" class="overflow-hidden rounded-lg border bg-muted">
        <video ref="video" class="h-[50dvh] w-full object-contain" aria-label="Immagine della fotocamera" autoplay muted playsinline />
      </div>
      <CameraProblem v-if="problem" :problem="problem" />

      <div role="status" class="flex flex-col gap-3">
        <template v-if="state !== 'off'">
          <p class="min-h-14 font-semibold">{{ repeated ? 'Questo QR è già stato letto: inquadra il prossimo.' : CAMERA_TEXT[state] }}</p>
        </template>
        <section v-else-if="look" :class="['rounded-lg border-4 px-4 py-3', look.class]" aria-label="Esito">
          <p class="flex items-center gap-2 text-2xl leading-tight font-bold"><component :is="look.icon" aria-hidden="true" class="size-8 shrink-0" />{{ look.title }}</p>
          <p v-if="look.order" class="mt-2 wrap-anywhere">
            <strong class="block text-5xl leading-none tabular-nums">n. {{ look.order.number }}</strong>
            <span class="mt-1 block text-3xl leading-tight font-semibold">{{ look.order.customer }}</span>
          </p>
          <p class="mt-2">{{ look.advice }}</p>
        </section>
        <p v-if="incomplete" class="rounded-md border-2 border-foreground bg-note px-3 py-2 font-semibold">{{ incomplete }}</p>
      </div>
      <SavingProblem :slow="slow" :failed="failed" />

      <DialogFooter :inert="settling || busy">
        <Button type="button" variant="outline" size="lg" class="touch-manipulation" @click="open = false">Chiudi</Button>
        <Button v-if="failed" type="button" size="lg" class="touch-manipulation" @click="keep">Salva di nuovo</Button>
        <Button v-else-if="state === 'off' && !busy" type="button" size="lg" class="touch-manipulation" @click="next">
          <Camera aria-hidden="true" />{{ problem ? 'Riprova' : look?.order ? 'Scansiona il prossimo' : 'Scansiona di nuovo' }}
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
