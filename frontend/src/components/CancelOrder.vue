<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { adviseRestock } from '../cancellation'
import { totalCents } from '../cart'
import type { TrackedOrder } from '../delivery'
import { useLocalStore, useSync } from '../injection'
import { formatPrice } from '../money'
import { MAX_REASON_LENGTH, type Money } from '../operations'
import { useSaving } from '../saving'
import { useSettling } from '../settling'
import ChoiceButtons from './ChoiceButtons.vue'
import MoneyChoice from './MoneyChoice.vue'
import SavingProblem from './SavingProblem.vue'

/** `order` as it is now: what is asked changes if the operator delivers it meanwhile. */
const props = defineProps<{ open: boolean; order: TrackedOrder }>()
const emit = defineEmits<{ close: [] }>()
const store = useLocalStore()
const sync = useSync()
const { busy, slow, failed, save } = useSaving()

/** Chosen by hand: from then on the proposal changes nothing. */
const picked = ref<boolean | null>(null)
const money = ref<Money | null>(null)
const reason = ref('')
watch(
  () => props.open,
  (open) => {
    if (!open) return
    picked.value = null
    money.value = null
    reason.value = ''
    failed.value = false
  },
)
// Cancelled by another device: there is nothing left to ask.
watch(() => !!props.order.cancellation, (cancelled) => cancelled && props.open && !busy.value && emit('close'))

const delivered = computed(() => props.order.status === 'delivered')
const advice = computed(() => adviseRestock(props.order, sync.slow.value ? 'offline' : sync.status.value, sync.operator.value))
const restock = computed({ get: () => picked.value ?? advice.value.restock, set: (value: boolean | null) => (picked.value = value) })
/** Whatever changes by itself has to be read before it can be confirmed. */
const settling = useSettling(() => props.open, () => `${props.order.status} ${advice.value.why}`, 700)
const amount = computed(() => `${formatPrice(totalCents(props.order.lines))}\u00a0€`)

/** Not the field, as it would by itself: its keyboard would cover the question. */
function focusWindow(event: Event) {
  event.preventDefault()
  ;(event.currentTarget as HTMLElement).focus()
}

async function cancel() {
  const { id, status } = props.order
  if (delivered.value && !money.value) return
  // False if it is no longer as shown: the window already says how it is now, and has to be confirmed again.
  if (!(await save(() => store.cancelOrder(id, status, { restock: restock.value, reason: reason.value, money: money.value })))) return
  sync.now()
  emit('close')
}
</script>

<template>
  <Dialog :open="open" @update:open="!settling && !busy && emit('close')">
    <DialogContent :aria-describedby="undefined" :show-close-button="false" class="grid-cols-[minmax(0,1fr)] gap-3 outline-none sm:max-w-xl" @open-auto-focus="focusWindow" @interact-outside.prevent>
      <DialogHeader>
        <DialogTitle class="wrap-anywhere">Annullare l'ordine n. {{ order.number }} di {{ order.customer }}?</DialogTitle>
      </DialogHeader>
      <!-- Both questions take the same room, so nothing moves if the order is delivered in the meantime. -->
      <div :inert="settling || busy" class="flex flex-col gap-2">
        <template v-if="delivered">
          <h3 id="money-question" class="flex min-h-14 items-end text-xl leading-7 font-semibold">È già stato consegnato. Che fine hanno fatto i soldi?</h3>
          <MoneyChoice v-model="money" :cents="totalCents(order.lines)" />
        </template>
        <template v-else>
          <h3 id="restock-question" class="flex min-h-14 items-end text-xl leading-7 font-semibold">Rimettere i prodotti a scorta?</h3>
          <ChoiceButtons v-model="restock" labelledby="restock-question" :options="[{ value: true, label: 'Sì, tornano a scorta' }, { value: false, label: 'No' }]" />
          <p role="status" class="min-h-14 leading-7"><strong>Proposta:</strong> {{ advice.why }}</p>
        </template>
      </div>
      <Field :inert="busy">
        <FieldLabel for="cancel-reason">Motivo, facoltativo</FieldLabel>
        <Input id="cancel-reason" v-model="reason" autocomplete="off" enterkeyhint="done" :maxlength="MAX_REASON_LENGTH" @keydown.enter="($event.target as HTMLElement).blur()" />
      </Field>
      <p class="min-h-28 leading-7 sm:min-h-21">
        <template v-if="delivered">I prodotti non tornano a scorta. Se il cliente ha ancora il foglietto n. {{ order.number }}, ritiralo. <strong>L'annullamento e la scelta sui soldi non si possono più cambiare.</strong></template>
        <template v-else><strong>Ritira il foglietto n. {{ order.number }} e restituisci {{ amount }}.</strong> L'annullamento è definitivo.</template>
      </p>
      <SavingProblem :slow="slow" :failed="failed" />
      <DialogFooter :inert="settling || busy">
        <Button type="button" variant="outline" size="lg" class="touch-manipulation" @click="emit('close')">Torna indietro</Button>
        <Button type="button" variant="destructive" size="lg" class="touch-manipulation" :disabled="delivered && !money" @click="cancel">Annulla l'ordine</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
