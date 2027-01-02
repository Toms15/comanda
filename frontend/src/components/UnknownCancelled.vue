<script setup lang="ts">
import { Ban } from '@lucide/vue'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useLocalStore, useSync } from '../injection'
import type { UnknownCancelled } from '../local-store'
import { useSaving } from '../saving'
import { useSettling } from '../settling'
import SavingProblem from './SavingProblem.vue'

/** A cancelled order that has never arrived here: it has no card, so what its QR said of it is all there is. */
const props = defineProps<{ order: UnknownCancelled }>()
const emit = defineEmits<{ close: [] }>()
const store = useLocalStore()
const sync = useSync()
const { busy, slow, failed, save } = useSaving()
const settling = useSettling(() => true, () => props.order.id)

async function see() {
  await save(() => store.seeCancellation(props.order.id))
  if (failed.value) return
  sync.now()
  emit('close')
}
</script>

<template>
  <Dialog open @update:open="emit('close')">
    <DialogContent :aria-describedby="undefined" class="sm:max-w-xl" @interact-outside.prevent>
      <DialogHeader class="text-left">
        <DialogTitle class="pr-12 wrap-anywhere">
          <span class="mb-3 flex items-center gap-2 rounded-md bg-destructive px-3 py-2 text-2xl leading-tight text-white"><Ban aria-hidden="true" class="size-8 shrink-0" />Annullato</span>
          <span class="block text-5xl leading-none tabular-nums">n. {{ order.number }}</span>
          {{ ' ' }}<span class="mt-2 block text-3xl leading-tight">{{ order.customer }}</span>
        </DialogTitle>
      </DialogHeader>
      <p v-if="order.reason" class="text-lg leading-tight wrap-anywhere"><strong>Motivo:</strong> {{ order.reason }}</p>
      <p>Quest'ordine non è ancora arrivato qui. <strong>Se te l'hanno detto a voce, non prepararlo.</strong> Se arriva, sarà già annullato.</p>
      <SavingProblem :slow="slow" :failed="failed" />
      <DialogFooter :inert="settling || busy">
        <Button type="button" variant="outline" size="lg" class="touch-manipulation" @click="emit('close')">Chiudi</Button>
        <Button type="button" size="lg" class="touch-manipulation" @click="see">Ho visto</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
