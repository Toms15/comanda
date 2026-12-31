<script setup lang="ts">
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useLocalStore, useSync } from '../injection'
import type { ClosedEvening } from '../local-store'
import { useSaving } from '../saving'
import { useSettling } from '../settling'
import { atTime, formatDate } from '../sync-text'
import SavingProblem from './SavingProblem.vue'

/** `evening` as it is now: an order may still arrive. */
const props = defineProps<{ open: boolean; evening: ClosedEvening }>()
const emit = defineEmits<{ close: [] }>()
const store = useLocalStore()
const sync = useSync()
const { busy, slow, failed, save } = useSaving()
const settling = useSettling(() => props.open, () => JSON.stringify(props.evening))

/** If it is no longer the last one the window already says which one is, and has to be confirmed again. */
async function reopen() {
  const { id } = props.evening
  if (!(await save(() => store.reopenEvening(id)))) return
  sync.now()
  emit('close')
}
</script>

<template>
  <Dialog :open="open" @update:open="!settling && !busy && emit('close')">
    <DialogContent :aria-describedby="undefined" :show-close-button="false" @interact-outside.prevent>
      <DialogHeader>
        <DialogTitle>Riaprire la serata di {{ formatDate(evening.openedAt) }}?</DialogTitle>
      </DialogHeader>
      <p>
        Chiusa {{ atTime(evening.closedAt, Date.now()) }}, {{ evening.orders === 0 ? 'senza ordini' : evening.orders === 1 ? 'con 1 ordine' : `con ${evening.orders} ordini` }}.
      </p>
      <p>Ordini, incasso e numeri proseguono da dove erano. Il prossimo foglietto è il <strong class="whitespace-nowrap">n. {{ evening.nextNumber }}</strong>.</p>
      <SavingProblem :slow="slow" :failed="failed" />
      <DialogFooter :inert="settling || busy">
        <Button type="button" variant="outline" size="lg" class="touch-manipulation" @click="emit('close')">Torna indietro</Button>
        <Button type="button" size="lg" class="touch-manipulation" @click="reopen">Riapri serata</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
