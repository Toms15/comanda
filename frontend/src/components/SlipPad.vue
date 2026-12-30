<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Delete } from '@lucide/vue'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import type { Order } from '../merge'
import { readSlip, TOO_HIGH, typeDigit } from '../numbering'
import { ownersOf } from '../open-orders'
import { useSettling } from '../settling'
import NumberOwners from './NumberOwners.vue'

/** The number on the paper slip, typed on keys of our own: the keyboard of the iPad would cover half of the screen. */
const props = defineProps<{ open: boolean; number: number; orders: Order[] }>()
const emit = defineEmits<{ use: [number: number]; close: [] }>()

const typed = ref('')
const problem = ref<string | null>(null)
watch(
  () => props.open,
  (open) => {
    if (!open) return
    typed.value = ''
    problem.value = null
  },
)
// A double tap on the number must not type, and even less close.
const waking = useSettling(() => props.open, undefined, 300)
const settling = useSettling(() => props.open)

const owners = computed(() => (typed.value ? ownersOf(props.orders, Number(typed.value)) : []))

function type(digit: string) {
  const next = typeDigit(typed.value, digit)
  problem.value = next === null ? TOO_HIGH : null
  if (next !== null) typed.value = next
}

function erase() {
  typed.value = typed.value.slice(0, -1)
  problem.value = null
}

function use() {
  const slip = readSlip(typed.value)
  if ('problem' in slip) problem.value = slip.problem
  else emit('use', slip.number)
}

function press({ key }: KeyboardEvent) {
  if (/^\d$/.test(key)) type(key)
  else if (key === 'Backspace') erase()
}
</script>

<template>
  <Dialog :open="open" @update:open="!settling && emit('close')">
    <DialogContent :aria-describedby="undefined" :show-close-button="false" class="grid-cols-[minmax(0,1fr)] gap-3 sm:max-w-md" @interact-outside.prevent @keydown="press">
      <DialogHeader>
        <DialogTitle>Numero del foglietto</DialogTitle>
      </DialogHeader>
      <output
        aria-label="Numero scritto"
        :class="['flex h-16 items-center justify-center rounded-md border-2 border-input text-5xl font-bold tabular-nums', !typed && 'text-muted-foreground opacity-50']"
      >{{ typed || number }}</output>
      <!-- Always as tall, so the keys stay still. -->
      <div class="h-12 leading-6">
        <p v-if="problem" role="alert" class="font-semibold text-destructive">{{ problem }}</p>
        <NumberOwners v-else-if="owners.length > 0" :owners="owners" />
        <p v-else>Vale per questo ordine. Dopo la conferma, i prossimi proseguono da qui.</p>
      </div>
      <div :inert="waking" class="grid grid-cols-3 gap-2">
        <Button
          v-for="digit in ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0']"
          :key="digit"
          type="button"
          variant="outline"
          :class="['min-h-15 touch-manipulation text-3xl tabular-nums select-none', digit === '0' && 'col-start-2']"
          @click="type(digit)"
        >
          {{ digit }}
        </Button>
        <Button type="button" variant="outline" class="min-h-15 touch-manipulation" aria-label="Cancella l'ultima cifra" @click="erase">
          <Delete aria-hidden="true" class="size-8" />
        </Button>
      </div>
      <DialogFooter :inert="settling">
        <Button type="button" variant="outline" size="lg" class="touch-manipulation" @click="emit('close')">Annulla</Button>
        <Button type="button" size="lg" class="touch-manipulation" @click="use">Usa il numero</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
