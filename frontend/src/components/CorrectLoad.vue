<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import type { ProductOnSale } from '../on-sale'
import type { Load } from '../stock'
import { formatSyncTime } from '../sync-text'

/** The second tap of a nervous finger must not press what has come under it. */
const SETTLE_MS = 500

/** Open while there is a load to correct. */
const props = defineProps<{ load: Load | null; product: ProductOnSale }>()
const emit = defineEmits<{ correct: [load: Load, actual: number]; close: [] }>()

const typed = ref('')
const settling = ref(false)
/** Kept while the dialog goes away. */
const shown = ref<Load | null>(null)
watch(
  () => props.load,
  (load, before) => {
    if (!load) return
    shown.value = load
    if (load.id === before?.id) return
    typed.value = ''
    settling.value = true
    setTimeout(() => (settling.value = false), SETTLE_MS)
  },
)

const actual = computed(() => (/^\d+$/.test(typed.value.trim()) ? Number(typed.value) : null))
const taken = computed(() => (shown.value && actual.value !== null ? shown.value.actual - actual.value : 0))
const outcome = computed(() => {
  if (actual.value === null) return 'Scrivi quanti pezzi erano, oppure 0 se il carico non doveva esserci.'
  if (taken.value === 0) return 'È la quantità già registrata: non cambia nulla.'
  if (taken.value < 0) return 'Erano di più: chiudi e registra un altro carico con quelli che mancano.'
  const { stock } = props.product
  if (!stock) return `Il carico passa da ${shown.value!.actual} a ${actual.value}.`
  return `La giacenza passa da ${stock.quantity} a ${stock.quantity - taken.value}.`
})

function correct() {
  if (props.load && taken.value > 0) emit('correct', props.load, actual.value!)
}
</script>

<template>
  <Dialog :open="load !== null" @update:open="!settling && emit('close')">
    <DialogContent v-if="shown" :aria-describedby="undefined" :show-close-button="false" @interact-outside.prevent>
      <DialogHeader>
        <DialogTitle>Correggi il carico</DialogTitle>
      </DialogHeader>
      <form novalidate :inert="settling" class="flex flex-col gap-4" @submit.prevent="correct">
        <p class="text-xl leading-tight wrap-anywhere">
          <strong>{{ product.name }}</strong>: +{{ shown.actual }} registrati, {{ formatSyncTime(shown.at, Date.now()) }}
        </p>
        <p v-if="shown.counted && product.stock" class="rounded-md border-2 border-foreground bg-note px-3 py-2 text-base leading-snug font-semibold">
          Dopo questo carico i pezzi sono stati contati, e la giacenza può essere già giusta. Controllala prima di correggere. Nel dubbio, riconta i pezzi a serata chiusa.
        </p>
        <Field>
          <FieldLabel for="actual">Quanti erano davvero?</FieldLabel>
          <Input
            id="actual"
            v-model="typed"
            inputmode="numeric"
            autocomplete="off"
            maxlength="4"
            class="h-16 text-3xl font-bold tabular-nums"
            aria-describedby="actual-outcome"
          />
        </Field>
        <!-- As tall whatever it says. -->
        <p id="actual-outcome" role="status" class="min-h-14 text-xl leading-7 font-semibold">{{ outcome }}</p>
        <DialogFooter>
          <Button type="button" variant="outline" size="lg" class="touch-manipulation" @click="emit('close')">Annulla</Button>
          <Button type="submit" size="lg" class="touch-manipulation" :disabled="taken <= 0">{{ taken > 0 ? `Togli ${taken}` : 'Togli' }}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
</template>
