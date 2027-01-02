<script setup lang="ts">
import { computed } from 'vue'
import { Ban, TriangleAlert } from '@lucide/vue'
import { Button } from '@/components/ui/button'
import { isToVerify } from '../cancellation'
import { totalCents } from '../cart'
import type { TrackedOrder } from '../delivery'
import { formatPrice } from '../money'
import { OUTCOME_TEXT } from '../status-text'
import { formatSyncTime } from '../sync-text'

/** What has become of a cancelled order, and what is left to do. */
const props = defineProps<{ order: TrackedOrder; now: number }>()
const emit = defineEmits<{ verify: [] }>()

const cancellation = computed(() => props.order.cancellation!)
const toVerify = computed(() => isToVerify(props.order))
const amount = computed(() => `${formatPrice(totalCents(props.order.lines))}\u00a0€`)
const stock = computed(() => {
  if (!cancellation.value.restock) return 'I prodotti non sono tornati a scorta.'
  return props.order.cancellation!.money ? 'I prodotti erano tornati a scorta e sono stati tolti di nuovo.' : 'I prodotti sono tornati a scorta.'
})
/** Whoever is preparing it has to stop. */
const warnOperator = computed(() => {
  if (props.order.status === 'delivered') return null
  if (props.order.cancelDelivery === 'queued') return "L'annullamento non è ancora partito: avvisa l'operatore a voce o mostragli il QR."
  if (props.order.cancelDelivery === 'refused') return "Il server ha rifiutato l'annullamento: avvisa l'operatore a voce o mostragli il QR."
  return "L'annullamento è sul server: l'operatore lo vede appena si sincronizza."
})
</script>

<template>
  <!-- A border, an icon and a word: never the colour alone. -->
  <section aria-labelledby="cancelled-title" :class="['flex flex-col gap-2 rounded-lg border-4 p-3 text-lg leading-tight', toVerify ? 'border-foreground bg-note' : 'border-destructive']">
    <h3 id="cancelled-title" :class="['flex flex-wrap items-center gap-x-2 text-2xl leading-tight font-bold', !toVerify && 'text-destructive']">
      <component :is="toVerify ? TriangleAlert : Ban" aria-hidden="true" class="size-7 shrink-0" />{{ toVerify ? 'Da verificare' : 'Annullato' }}
      <span class="ml-auto text-lg font-semibold tabular-nums">{{ toVerify ? 'annullato ' : '' }}{{ formatSyncTime(cancellation.at, now) }}</span>
    </h3>
    <p v-if="cancellation.reason" class="wrap-anywhere"><strong>Motivo:</strong> {{ cancellation.reason }}</p>
    <template v-if="toVerify">
      <p>L'operatore lo ha consegnato: di' che fine hanno fatto i {{ amount }}.</p>
      <Button type="button" size="lg" class="touch-manipulation" @click="emit('verify')">Verifica i soldi</Button>
    </template>
    <p v-else-if="cancellation.money">
      <strong>{{ OUTCOME_TEXT[cancellation.money] }}:</strong> i {{ amount }} {{ cancellation.money === 'kept' ? "contano nell'incasso" : "non contano nell'incasso" }}.
    </p>
    <p v-else><strong>Ritira il foglietto n. {{ order.number }} e restituisci {{ amount }}.</strong> Non conta nell'incasso.</p>
    <p>{{ stock }}</p>
    <p v-if="warnOperator" :class="order.cancelDelivery !== 'server' && 'font-bold'">{{ warnOperator }}</p>
  </section>
</template>
