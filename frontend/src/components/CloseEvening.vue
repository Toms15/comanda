<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { CircleCheck, TriangleAlert } from '@lucide/vue'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { nothingUnfinished } from '../closing'
import { useLocalStore, useSync } from '../injection'
import { useLive } from '../live'
import { useSaving } from '../saving'
import { useSettling } from '../settling'
import SavingProblem from './SavingProblem.vue'

/** `current`: the evening in progress now. `selling`: there is an order in progress, which would have no evening. `change`: the last one still shows the change to give. */
const props = defineProps<{ eveningId: string; current: string | undefined; selling: boolean; change: boolean }>()
const emit = defineEmits<{ close: []; closed: []; sell: [] }>()
const store = useLocalStore()
const sync = useSync()
const { busy, slow, failed, save } = useSaving()

/** What is on the screen is what is confirmed: if it has changed in the meantime nothing is saved, and it is asked again. */
const unfinished = useLive(() => store.unfinished(props.eveningId))
const rows = computed(() => {
  if (!unfinished.value) return []
  const { open, toVerify, queued, refused, doubtful } = unfinished.value
  return [
    open > 0 && { title: open === 1 ? '1 ordine aperto' : `${open} ordini aperti`, text: `${open === 1 ? 'Si vede' : 'Si vedono'} ancora in «Ordini», e l'operatore può consegnare anche dopo la chiusura.` },
    toVerify > 0 && { title: toVerify === 1 ? '1 ordine da verificare' : `${toVerify} ordini da verificare`, text: "Manca l'esito dei soldi. Puoi dirlo anche dopo, in «Ordini»." },
    queued > 0 && { title: queued === 1 ? '1 operazione non ancora inviata' : `${queued} operazioni non ancora inviate`, text: `${queued === 1 ? 'Parte da sola' : 'Partono da sole'} con la rete: lascia aperta l'app.` },
    refused > 0 && { title: refused === 1 ? '1 operazione rifiutata dal server' : `${refused} operazioni rifiutate dal server`, text: `${refused === 1 ? 'Non parte da sola' : 'Non partono da sole'}: non eliminare l'app e avvisa chi la gestisce.` },
    doubtful && { title: 'Dati da ricontrollare con il server', text: "Si ricontrollano da soli con la rete: lascia aperta l'app." },
  ].filter((row) => row !== false)
})
const opened = ref(false)
watch(unfinished, (now) => now && (opened.value = true), { immediate: true })
const settling = useSettling(() => opened.value, () => `${props.selling} ${JSON.stringify(unfinished.value)}`, 700)

// Closed on another device: there is nothing left to ask. Not while saving, when it may be this one that has closed it.
watch(() => [props.current, busy.value], () => props.current !== props.eveningId && !busy.value && !done && emit('close'))
let done = false

async function closeEvening() {
  const seen = unfinished.value
  if (!seen || !(await save(async () => (done = await store.closeEvening(props.eveningId, seen))))) return
  sync.now()
  emit('closed')
}
</script>

<template>
  <Dialog open @update:open="!settling && !busy && emit('close')">
    <DialogContent :aria-describedby="undefined" :show-close-button="false" class="grid-cols-[minmax(0,1fr)] sm:max-w-xl" @interact-outside.prevent>
      <DialogHeader>
        <DialogTitle>{{ selling ? "Prima finisci l'ordine in corso" : 'Chiudere la serata?' }}</DialogTitle>
      </DialogHeader>
      <template v-if="selling">
        <p>In «Vendita» c'è un ordine non ancora confermato. Confermalo o svuotalo, poi chiudi la serata.</p>
        <DialogFooter :inert="settling">
          <Button type="button" variant="outline" size="lg" class="touch-manipulation" @click="emit('close')">Torna indietro</Button>
          <Button type="button" size="lg" class="touch-manipulation" @click="emit('sell')">Vai all'ordine</Button>
        </DialogFooter>
      </template>
      <template v-else>
        <template v-if="unfinished">
          <p v-if="nothingUnfinished(unfinished)" class="flex items-center gap-2 font-semibold">
            <CircleCheck aria-hidden="true" class="size-6 shrink-0" />Nessun ordine in sospeso e niente da inviare.
          </p>
          <ul v-else aria-label="In sospeso" class="flex flex-col gap-2">
            <li v-for="{ title, text } in rows" :key="text" class="flex gap-2 rounded-md border-2 border-foreground bg-note px-3 py-2">
              <TriangleAlert aria-hidden="true" class="mt-0.5 size-6 shrink-0" />
              <span class="min-w-0"><strong class="block text-xl leading-7">{{ title }}</strong><span class="block text-base leading-snug">{{ text }}</span></span>
            </li>
          </ul>
          <p v-if="unfinished.another" class="font-semibold">C'è un'altra serata ancora aperta: chiusa questa, si torna a quella.</p>
        </template>
        <p v-if="change">Il resto dell'ultimo ordine sparirà dallo schermo.</p>
        <p>Dopo la chiusura non si confermano altri ordini. Se hai sbagliato, puoi riaprire la serata.</p>
        <SavingProblem :slow="slow" :failed="failed" />
        <DialogFooter :inert="settling || busy">
          <Button type="button" variant="outline" size="lg" class="touch-manipulation" @click="emit('close')">Torna indietro</Button>
          <Button type="button" size="lg" class="touch-manipulation" :disabled="!unfinished" @click="closeEvening">
            {{ rows.length > 0 ? 'Chiudi lo stesso' : 'Chiudi serata' }}
          </Button>
        </DialogFooter>
      </template>
    </DialogContent>
  </Dialog>
</template>
