<script lang="ts">
import type { Component } from 'vue'
import type { Slip, Unreadable } from '../exchange-qr'

/** What to say of a QR. `action` is what is left to do with it, besides going on with the next one. */
export type Outcome = { icon: Component; class: string; title: string; advice: string; slip?: Slip; items?: string[]; action?: { label: string; run: () => Promise<Outcome> } }
export type UnreadableText = Record<Unreadable, { title: string; advice: string }>
</script>

<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { Camera, CircleAlert } from '@lucide/vue'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { createScan, type Begun, type QrType, type Read } from '../exchange-qr'
import { useSync } from '../injection'
import { CAMERA_TEXT, useQrCamera } from '../qr-camera'
import { useSaving } from '../saving'
import { useSettling } from '../settling'
import CameraProblem from './CameraProblem.vue'
import SavingProblem from './SavingProblem.vue'

/**
 * Reads what the other device shows, one thing after the other. The camera is on only while it looks for one. `keep` saves what has
 * been read, and answers with what to say of it.
 */
const props = defineProps<{ wanted: readonly QrType[]; unreadable: UnreadableText; keep: (read: Read) => Promise<Outcome> }>()
const open = defineModel<boolean>('open', { required: true })
const sync = useSync()

const scan = createScan(props.wanted, () => performance.now())
/** Things of which only some of the QRs have been read: nothing of them is saved. */
const begun = shallowRef<Begun[]>([])
const repeated = ref(false)
const outcome = shallowRef<Outcome | null>(null)
/** It is not among what this window can use. */
const refused = ref(false)
/** Read and not saved yet. */
let read: Read | null = null
const { busy, slow, failed, save } = useSaving()

const video = useTemplateRef<HTMLVideoElement>('video')
const { state, problem, start, stop } = useQrCamera(video, (text) => {
  const look = scan.look(text)
  repeated.value = look.state === 'repeated'
  if (look.state === 'nothing' || look.state === 'repeated') return false
  begun.value = scan.begun()
  if (look.state === 'piece') return false
  if (look.state === 'read') {
    read = look.read
    void keepRead()
  } else {
    refused.value = true
    outcome.value = { icon: CircleAlert, class: 'border-destructive', ...props.unreadable[look.state] }
  }
  return true
})

async function keepRead() {
  const now = read
  if (!now) return
  const saved = await save(() => props.keep(now))
  if (!saved) return
  read = null
  outcome.value = saved
  sync.now()
}

async function act() {
  const action = outcome.value?.action
  if (!action) return
  const done = await save(action.run)
  if (done) outcome.value = done
}

function next() {
  outcome.value = null
  refused.value = false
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
  if (read) return keepRead()
  // The picture has to be in the page.
  await nextTick()
  if (open.value) next()
})

const DIVIDED: Record<QrType, { begin: string; end: string }> = {
  order: { begin: 'Un ordine è diviso', end: 'non è salvato' },
  cancel: { begin: 'Un annullamento è diviso', end: 'non è salvato' },
  stock: { begin: 'Le scorte sono divise', end: 'non cambia nulla' },
}
const pieces = new Intl.ListFormat('it')
const incomplete = computed(() => {
  const last = begun.value.at(-1)
  if (!last) return null
  const { type, missing, count } = last
  const which = missing.length === 1 ? `manca il QR ${missing[0]}` : `mancano i QR ${pieces.format(missing.map(String))}`
  const others = begun.value.length - 1
  return `${DIVIDED[type].begin} in ${count} QR: ${which}. Finché non li leggi tutti ${DIVIDED[type].end}.${others ? ` Ce ${others === 1 ? "n'è un altro incompleto" : `ne sono altri ${others} incompleti`}.` : ''}`
})
// The buttons change under the finger that has just turned on the camera.
const settling = useSettling(() => open.value, () => `${state.value === 'off'} ${outcome.value?.title} ${!!outcome.value?.action}`)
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
        <section v-else-if="outcome" :class="['rounded-lg border-4 px-4 py-3', outcome.class]" aria-label="Esito">
          <p class="flex items-center gap-2 text-2xl leading-tight font-bold"><component :is="outcome.icon" aria-hidden="true" class="size-8 shrink-0" />{{ outcome.title }}</p>
          <p v-if="outcome.slip" class="mt-2 wrap-anywhere">
            <strong class="block text-5xl leading-none tabular-nums">n. {{ outcome.slip.number }}</strong>
            <span class="mt-1 block text-3xl leading-tight font-semibold">{{ outcome.slip.customer }}</span>
          </p>
          <ul v-if="outcome.items?.length" class="mt-2 divide-y border-y text-xl leading-tight">
            <li v-for="item in outcome.items" :key="item" class="py-1.5 font-semibold wrap-anywhere">{{ item }}</li>
          </ul>
          <p class="mt-2 wrap-anywhere">{{ outcome.advice }}</p>
        </section>
        <p v-if="incomplete" class="rounded-md border-2 border-foreground bg-note px-3 py-2 font-semibold">{{ incomplete }}</p>
      </div>
      <SavingProblem :slow="slow" :failed="failed" />

      <DialogFooter :inert="settling || busy">
        <Button type="button" variant="outline" size="lg" class="touch-manipulation" @click="open = false">Chiudi</Button>
        <Button v-if="failed && read" type="button" size="lg" class="touch-manipulation" @click="keepRead">Salva di nuovo</Button>
        <Button v-else-if="state === 'off' && !busy" type="button" size="lg" :variant="outcome?.action ? 'outline' : 'default'" class="touch-manipulation" @click="next">
          <Camera aria-hidden="true" />{{ problem ? 'Riprova' : outcome && !refused ? 'Scansiona il prossimo' : 'Scansiona di nuovo' }}
        </Button>
        <Button v-if="outcome?.action && state === 'off'" type="button" size="lg" class="touch-manipulation" @click="act">{{ outcome.action.label }}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
