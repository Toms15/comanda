<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { isToVerify } from '../cancellation'
import { totalCents } from '../cart'
import type { Order } from '../merge'
import { useLocalStore, useSync } from '../injection'
import type { Money } from '../operations'
import { useSaving } from '../saving'
import { useSettling } from '../settling'
import MoneyChoice from './MoneyChoice.vue'
import SavingProblem from './SavingProblem.vue'

/** `order` as it is now: the operator may take the delivery back meanwhile. */
const props = defineProps<{ open: boolean; order: Order }>()
const emit = defineEmits<{ close: [] }>()
const store = useLocalStore()
const sync = useSync()
const { busy, slow, failed, save } = useSaving()

const money = ref<Money | null>(null)
watch(
  () => props.open,
  (open) => {
    if (!open) return
    money.value = null
    failed.value = false
  },
)
const needed = computed(() => isToVerify(props.order))
const settling = useSettling(() => props.open, () => needed.value)
// Closed by another device: there is nothing left to ask.
watch(() => props.order.cancellation?.money, (known) => known && props.open && !busy.value && emit('close'))

async function resolve() {
  const { id } = props.order
  const chosen = money.value
  if (!chosen || !(await save(() => store.resolveOrder(id, chosen)))) return
  sync.now()
  emit('close')
}
</script>

<template>
  <Dialog :open="open" @update:open="!settling && !busy && emit('close')">
    <DialogContent :aria-describedby="undefined" :show-close-button="false" class="grid-cols-[minmax(0,1fr)] gap-3 sm:max-w-xl" @interact-outside.prevent>
      <DialogHeader>
        <DialogTitle class="wrap-anywhere">Ordine n. {{ order.number }} di {{ order.customer }}</DialogTitle>
      </DialogHeader>
      <p class="min-h-14 leading-7">
        <template v-if="needed || order.cancellation?.money">
          Lo hai annullato, ma l'operatore lo ha consegnato.<template v-if="order.cancellation?.restock"> I prodotti tornati a scorta verranno tolti di nuovo.</template>
        </template>
        <template v-else>L'operatore ha corretto la consegna: l'ordine non è stato consegnato e non c'è più niente da verificare.</template>
      </p>
      <div :inert="settling || busy || !needed" :class="['flex flex-col gap-2', !needed && 'invisible']">
        <h3 id="money-question" class="flex items-end text-xl leading-7 font-semibold">Che fine hanno fatto i soldi?</h3>
        <MoneyChoice v-model="money" :cents="totalCents(order.lines)" />
        <p class="leading-7 font-semibold">Dopo la conferma questa scelta non si può più cambiare.</p>
      </div>
      <SavingProblem :slow="slow" :failed="failed" />
      <DialogFooter :inert="settling || busy">
        <Button type="button" variant="outline" size="lg" class="touch-manipulation" @click="emit('close')">{{ needed ? 'Decido dopo' : 'Chiudi' }}</Button>
        <Button type="button" size="lg" :class="['touch-manipulation', !needed && 'invisible']" :disabled="!money || !needed" @click="resolve">Conferma</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
