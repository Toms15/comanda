<script setup lang="ts">
import { computed, watch } from 'vue'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useLocalStore, useSync } from '../injection'
import { useLive } from '../live'
import { useSaving } from '../saving'
import { useSettling } from '../settling'
import SavingProblem from './SavingProblem.vue'

/** For an evening opened on a device that may never come back: only its orders are here. */
const emit = defineEmits<{ close: [] }>()
const store = useLocalStore()
const sync = useSync()
const { busy, slow, failed, save } = useSaving()

/** What is on the screen is what is confirmed. */
const missing = useLive(store.missingEvening)
const orders = computed(() => {
  if (!missing.value?.orders) return ''
  const { orders, open } = missing.value
  const arrived = orders === 1 ? 'è arrivato 1 ordine' : `sono arrivati ${orders} ordini`
  return `Di questa serata ${arrived}${open ? `, ${open} ancora ${open === 1 ? 'aperto' : 'aperti'}` : ''}.`
})
const settling = useSettling(() => true, () => JSON.stringify(missing.value), 700)
// Its opening has arrived, or it has been closed elsewhere: there is nothing left to ask.
watch([missing, busy], () => missing.value === null && !busy.value && emit('close'))

async function close() {
  const seen = missing.value
  if (!seen || !(await save(() => store.closeMissingEvening(seen)))) return
  sync.now()
  emit('close')
}
</script>

<template>
  <Dialog open @update:open="!settling && !busy && emit('close')">
    <DialogContent :aria-describedby="undefined" :show-close-button="false" class="grid-cols-[minmax(0,1fr)] sm:max-w-xl" @interact-outside.prevent>
      <DialogHeader>
        <DialogTitle>Chiudere la serata mai arrivata?</DialogTitle>
      </DialogHeader>
      <p>È stata aperta su un altro dispositivo, e al server non è mai arrivata la sua apertura. {{ orders }}</p>
      <p class="rounded-md border-2 border-foreground bg-note px-3 py-2 font-semibold">
        L'altro dispositivo può avere ancora ordini pagati da inviare. Se funziona, prima collegalo alla rete, apri lì l'app e aspetta.
      </p>
      <p>Se è rotto o perso, chiudi la serata: gli ordini arrivati restano in «Ordini», e quelli che arrivassero dopo sono salvati lo stesso. Non si può riaprire da qui.</p>
      <SavingProblem :slow="slow" :failed="failed" />
      <DialogFooter :inert="settling || busy">
        <Button type="button" variant="outline" size="lg" class="touch-manipulation" @click="emit('close')">Torna indietro</Button>
        <Button type="button" size="lg" class="touch-manipulation" :disabled="!missing" @click="close">Chiudi questa serata</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
