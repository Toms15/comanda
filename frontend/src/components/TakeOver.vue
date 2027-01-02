<script setup lang="ts">
import { computed, ref } from 'vue'
import { TriangleAlert } from '@lucide/vue'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useApi, useLocalStore, useSync } from '../injection'
import { useMinute } from '../minute'
import type { SeatRole } from '../seat'
import { rivalFacts } from '../seat-text'
import { useSettling } from '../settling'
import { takeOver, type Takeover } from '../takeover'

/** Before taking the place of another device: what may be missing. It closes by itself once this one has it, because what is behind it changes. */
defineProps<{ role: SeatRole }>()
const emit = defineEmits<{ close: [] }>()
const api = useApi()
const store = useLocalStore()
const sync = useSync()
const now = useMinute()

const online = computed(() => sync.status.value === 'online')
const facts = computed(() => rivalFacts(sync.rival.value, now.value))
const busy = ref(false)
const outcome = ref<Takeover | null>(null)
const PROBLEM: Record<Exclude<Takeover, 'taken'>, string> = {
  changed: 'Non fatto: nel frattempo è cambiato il dispositivo attivo. Rileggi e conferma di nuovo.',
  'signed-out': "L'accesso è scaduto: esci da qui, tocca «Cosa fare?» in alto e accedi di nuovo.",
  unanswered: "Il server non ha risposto, e non si sa se il cambio è fatto. L'app lo controlla da sola: aspetta, oppure tocca di nuovo «Subentra».",
  storage: "Questo dispositivo non riesce a salvare i dati. Chiudi l'app e riaprila, senza mai eliminarla.",
}
const problem = computed(() => (outcome.value && outcome.value !== 'taken' ? PROBLEM[outcome.value] : null))

// Not at every minute that goes by: only when there is something else to read.
const settling = useSettling(() => true, () => {
  const rival = sync.rival.value
  return [rival?.generation, rival?.contact.state, rival?.queued, online.value, problem.value].join()
}, 700)

async function confirm() {
  if (busy.value || settling.value || !online.value) return
  busy.value = true
  outcome.value = null
  outcome.value = await takeOver({ api, store }, sync.rival.value?.generation ?? null)
  busy.value = false
  sync.now()
}
</script>

<template>
  <Dialog open @update:open="!busy && emit('close')">
    <DialogContent :aria-describedby="undefined" :show-close-button="false" class="grid-cols-[minmax(0,1fr)] sm:max-w-xl" @interact-outside.prevent>
      <DialogHeader>
        <DialogTitle>Lavorare da questo dispositivo?</DialogTitle>
      </DialogHeader>
      <div class="flex gap-2 rounded-md border-2 border-foreground bg-note px-3 py-2">
        <TriangleAlert aria-hidden="true" class="mt-0.5 size-6 shrink-0" />
        <div class="flex min-w-0 flex-col gap-1">
          <p v-for="text in facts" :key="text" class="font-semibold">{{ text }}</p>
          <p class="text-base leading-snug">Ciò che non ha ancora inviato arriva solo quando torna in rete: tienilo acceso e non eliminare l'app.</p>
        </div>
      </div>
      <p>Avvisa chi usa l'altro dispositivo: può continuare a lavorare finché non si collega, e anche dopo se la sua app non è aggiornata.</p>
      <p v-if="role === 'cashier'">I numeri ripartono dal più alto arrivato al server: prima del primo ordine controlla il foglietto.</p>
      <p v-if="!online" role="alert" class="font-semibold text-destructive">Serve la rete: solo il server può far lavorare questo dispositivo al posto dell'altro. Aspetta che in alto torni «Online».</p>
      <p v-else-if="problem" role="alert" class="font-semibold text-destructive">{{ problem }}</p>
      <DialogFooter :inert="settling || busy">
        <Button type="button" variant="outline" size="lg" class="touch-manipulation" @click="emit('close')">Annulla</Button>
        <Button type="button" size="lg" class="touch-manipulation" :disabled="!online" @click="confirm">{{ busy ? 'Un attimo…' : 'Subentra' }}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
