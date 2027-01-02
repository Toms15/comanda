<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { useLocalStore, useSync } from '../injection'
import { useLive } from '../live'
import { useMinute } from '../minute'
import type { Draft } from '../cart'
import { formatPrice } from '../money'
import type { Seat, SeatRole } from '../seat'
import { rivalFacts, SEAT_TEXT } from '../seat-text'
import { useSettling } from '../settling'
import { atTime, SYNC_TEXT } from '../sync-text'
import TakeOver from './TakeOver.vue'

/** In place of the work, on a device that is not the one at work. Without a `seat` the server has still to say who is. */
const props = defineProps<{ role: SeatRole; seat: Seat | null; draft?: Draft | null }>()
const sync = useSync()
const unsent = useLive(useLocalStore().unsent)
const now = useMinute()

const state = computed(() => props.seat?.state ?? 'receiving')
const waiting = computed(() => state.value === 'receiving')
const title = computed(() => {
  if (waiting.value) return 'Un attimo: ricevo i dati'
  return state.value === 'replaced' ? 'Questo dispositivo è stato sostituito' : SEAT_TEXT[props.role].busy
})
const online = computed(() => sync.status.value === 'online')

/** What is still here. Nothing is said until it has been read. */
const left = computed(() => {
  if (!unsent.value) return null
  const { queued, refused, doubtful } = unsent.value
  const texts = []
  if (queued > 0) texts.push(`${queued === 1 ? "C'è ancora 1 operazione da inviare: parte da sola" : `Ci sono ancora ${queued} operazioni da inviare: partono da sole`} con la rete. Lascia aperta l'app.`)
  else if (doubtful) texts.push("Ci sono dati da ricontrollare con il server: lascia aperta l'app.")
  if (refused > 0) texts.push(`${refused === 1 ? "C'è 1 operazione rifiutata" : `Ci sono ${refused} operazioni rifiutate`} dal server: in alto leggi cosa fare, e non eliminare l'app.`)
  if (texts.length === 0 && state.value === 'replaced') texts.push(`Tutto ciò che hai confermato qui è arrivato al server: ${props.draft ? "prima di uscire rifai l'ordine qui sotto" : 'puoi uscire'}.`)
  return texts
})

const asking = ref(false)
watch(state, () => (asking.value = false))
const settling = useSettling(() => true, () => state.value, 700)
</script>

<template>
  <Card class="mx-auto mb-6 w-full max-w-xl" :inert="settling">
    <CardHeader>
      <CardTitle as="h2" class="leading-tight">{{ title }}</CardTitle>
    </CardHeader>
    <CardContent class="flex flex-col gap-4">
      <template v-if="waiting">
        <p role="status">Si comincia appena sono arrivati tutti i dati dal server.</p>
        <p v-if="SYNC_TEXT[sync.status.value].advice" role="alert" class="font-semibold">{{ SYNC_TEXT[sync.status.value].advice }}</p>
      </template>
      <template v-else>
        <p v-if="state === 'replaced'" role="alert">D{{ atTime(seat!.since, now) }} {{ SEAT_TEXT[role].works }} su un altro dispositivo. {{ SEAT_TEXT[role].stopped }}</p>
        <p v-else>Ne lavora uno solo per volta, così ordini e numeri non si confondono.</p>
        <p v-for="text in left" :key="text" class="font-semibold">{{ text }}</p>
        <section v-if="draft" aria-label="Ordine non confermato" class="rounded-md border-2 border-foreground bg-note px-3 py-2">
          <h3 class="text-xl font-bold">Ordine non confermato: rifallo sull'altro dispositivo</h3>
          <ul v-if="draft.lines.length > 0">
            <li v-for="line in draft.lines" :key="line.productId" class="wrap-anywhere"><strong class="tabular-nums">{{ line.quantity }}</strong> × {{ line.name }}</li>
          </ul>
          <p v-if="draft.customer" class="wrap-anywhere">Nome: <strong>{{ draft.customer }}</strong></p>
          <p v-if="draft.note" class="wrap-anywhere">Nota: <strong>{{ draft.note }}</strong></p>
          <p>Totale: <strong class="tabular-nums">{{ formatPrice(draft.totalCents) }} €</strong></p>
        </section>
        <div class="flex flex-col gap-3 border-t pt-4">
          <p>{{ state === 'replaced' ? 'Vuoi tornare a lavorare qui?' : 'Vuoi usare questo al suo posto?' }}</p>
          <p v-if="online" class="text-base leading-snug">{{ rivalFacts(sync.rival.value, now)[0] }}</p>
          <p v-else class="text-base leading-snug">Serve la rete: solo il server può far lavorare questo dispositivo al posto dell'altro.</p>
          <Button type="button" size="lg" :variant="state === 'replaced' ? 'outline' : 'default'" class="touch-manipulation" @click="asking = true">
            {{ state === 'replaced' ? 'Torna a lavorare qui…' : 'Usa questo dispositivo…' }}
          </Button>
          <p class="text-base leading-snug">Altrimenti tocca «Esci», in alto.</p>
        </div>
      </template>
    </CardContent>
  </Card>
  <TakeOver v-if="asking" :role="role" @close="asking = false" />
</template>
