<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { missingHere, type Counting, type CountOutcome } from '../counting'
import { useLocalStore, useSync } from '../injection'
import { useLive } from '../live'
import { useMinute } from '../minute'
import { stockSaving } from '../stock-saving'
import CountForm from './CountForm.vue'
import SavingProblem from './SavingProblem.vue'

/** The count made by the operator. `count` saves it, and answers undefined if it could not. */
const props = defineProps<{
  open: boolean
  name: string
  stock: number
  counting: Counting
  count: (counted: number, seen: number) => Promise<CountOutcome | undefined>
}>()
const emit = defineEmits<{ close: [] }>()

const sync = useSync()
const state = useLive(useLocalStore().syncState)
const now = useMinute()
const missing = computed(() => missingHere(sync.status.value, state.value?.syncedAt ?? null, props.counting.doubtful, sync.cashier.value, now.value, sync.awaited.value))

const failed = ref(false)
const changed = ref(false)
const changedText = ref<HTMLElement | null>(null)
/** As in `SavingProblem`. */
watch(changed, () => changedText.value?.scrollIntoView({ block: 'center' }), { flush: 'post' })
watch(
  () => props.open,
  () => {
    failed.value = false
    changed.value = false
  },
)

async function save(counted: number, seen: number) {
  failed.value = false
  changed.value = false
  const outcome = await props.count(counted, seen)
  if (outcome === 'saved' || outcome === 'same') return emit('close')
  failed.value = outcome === undefined
  // With the evening open the form itself says so.
  changed.value = outcome === 'changed'
}
</script>

<template>
  <Dialog :open="open" @update:open="!stockSaving.busy && emit('close')">
    <DialogContent :aria-describedby="undefined" :show-close-button="false" class="grid-cols-[minmax(0,1fr)]" @interact-outside.prevent>
      <DialogHeader>
        <DialogTitle class="leading-tight wrap-anywhere">Conta i pezzi: {{ name }}</DialogTitle>
      </DialogHeader>
      <CountForm :stock="stock" :undelivered="counting.undelivered" :closed="counting.closed" :missing="missing" :busy="stockSaving.busy" :problem="`${changed} ${failed}`" @count="save" @close="emit('close')">
        <template v-if="sync.awaited.value.length > 0" #missing><p>Se quel dispositivo non tornerà più, l'admin può toglierlo da questo avviso in «Conta i pezzi».</p></template>
        <p v-if="changed" ref="changedText" role="alert" class="font-semibold text-destructive">Non registrato: la giacenza era appena cambiata. Controlla la differenza e conferma di nuovo.</p>
        <SavingProblem :slow="stockSaving.slow" :failed="failed" />
      </CountForm>
    </DialogContent>
  </Dialog>
</template>
