<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { QrCode } from '@lucide/vue'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { totalCents } from '../cart'
import type { TrackedOrder } from '../delivery'
import { useOffers } from '../injection'
import { useMinute } from '../minute'
import { formatPrice } from '../money'
import { isOpen } from '../open-orders'
import { useSettling } from '../settling'
import { DELIVERY_TEXT, STATUS_TEXT } from '../status-text'
import { formatSyncTime } from '../sync-text'
import CancelledNotice from './CancelledNotice.vue'
import CancelOrder from './CancelOrder.vue'
import DeliveryLabel from './DeliveryLabel.vue'
import OrderNote from './OrderNote.vue'
import ResolveOrder from './ResolveOrder.vue'

/**
 * `order` is kept while the window goes away. `serving`: there is an evening open. `selling`: there is another order in progress,
 * whose place one done again would take.
 */
const props = defineProps<{ open: boolean; order: TrackedOrder | undefined; serving: boolean; selling: boolean }>()
const emit = defineEmits<{ close: []; redo: [order: TrackedOrder] }>()
const now = useMinute()

/** The window above this one. */
const asking = ref<'cancel' | 'verify' | null>(null)
watch(() => props.open, () => (asking.value = null))
// Its buttons change when the order is cancelled, and come back under the finger when the window above goes away.
const settling = useSettling(() => props.open, () => `${asking.value} ${!!props.order?.cancellation}`)
const { toShow, show } = useOffers()
const offered = computed(() => toShow.value.some(({ id }) => id === props.order?.id))
/** The window of the QR takes the place of this one. */
function showQr(order: TrackedOrder) {
  emit('close')
  show(order.id)
}
const cancelled = computed(() => !!props.order?.cancellation)
/** Once it is delivered the operator has nothing left to do. */
const hasQr = computed(() => !!props.order && (isOpen(props.order) || (cancelled.value && props.order.status !== 'delivered')))
</script>

<template>
  <Dialog :open="open && !!order" @update:open="emit('close')">
    <DialogContent v-if="order" :aria-describedby="undefined" class="sm:max-w-xl" @interact-outside.prevent>
      <DialogHeader>
        <DialogTitle class="wrap-anywhere">
          <span class="block text-5xl leading-none tabular-nums">n. {{ order.number }}</span>
          {{ ' ' }}<span class="mt-2 block text-3xl leading-tight">{{ order.customer }}</span>
        </DialogTitle>
      </DialogHeader>
      <CancelledNotice v-if="cancelled" :order="order" :now="now" :inert="settling" @verify="asking = 'verify'" />
      <OrderNote v-if="order.note" :note="order.note" />
      <dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
        <dt>Confermato</dt>
        <dd class="font-semibold tabular-nums">{{ formatSyncTime(order.confirmedAt, now) }}</dd>
        <dt>Preparazione</dt>
        <dd class="flex items-center gap-1.5 font-semibold">
          <component :is="STATUS_TEXT[order.status].icon" aria-hidden="true" class="size-5 shrink-0" />{{ STATUS_TEXT[order.status].name }}
        </dd>
        <dt>Invio</dt>
        <dd class="font-semibold">
          <DeliveryLabel :delivery="order.delivery" />
          <span v-if="!cancelled && DELIVERY_TEXT[order.delivery].advice" class="block text-base leading-snug font-normal">{{ DELIVERY_TEXT[order.delivery].advice }}</span>
        </dd>
      </dl>
      <ul aria-label="Prodotti" class="divide-y border-y text-xl leading-tight">
        <li v-for="(line, index) in order.lines" :key="index" class="flex gap-2 py-1.5">
          <strong class="shrink-0 tabular-nums">{{ line.quantity }} ×</strong>
          <span class="min-w-0 grow wrap-anywhere">{{ line.name }}</span>
          <span class="shrink-0 tabular-nums">{{ formatPrice(line.priceCents * line.quantity) }} €</span>
        </li>
      </ul>
      <p class="flex items-baseline justify-between gap-4 text-xl font-semibold">
        <span>Totale</span>
        <strong class="text-3xl leading-none tabular-nums">{{ formatPrice(totalCents(order.lines)) }} €</strong>
      </p>
      <p v-if="cancelled && !serving" class="text-base leading-snug">Per rifarlo apri prima una serata in «Vendita».</p>
      <p v-else-if="cancelled" class="text-base leading-snug">
        {{ selling ? "Per rifarlo finisci o svuota prima l'ordine in corso in «Vendita»." : 'Se lo rifai usa un foglietto nuovo: i prodotti hanno i prezzi di adesso.' }}
      </p>
      <DialogFooter :inert="settling">
        <Button v-if="cancelled" type="button" variant="outline" size="lg" class="touch-manipulation" :disabled="!serving || selling" @click="emit('redo', order)">Rifai l'ordine</Button>
        <Button v-else type="button" variant="outline" size="lg" class="mr-auto touch-manipulation border-2 border-destructive text-destructive" @click="asking = 'cancel'">Annulla l'ordine…</Button>
        <Button v-if="hasQr" type="button" :variant="offered ? 'default' : 'outline'" size="lg" class="touch-manipulation px-4" @click="showQr(order)"><QrCode aria-hidden="true" />Mostra QR</Button>
        <Button type="button" variant="outline" size="lg" class="touch-manipulation" @click="emit('close')">Chiudi</Button>
      </DialogFooter>
      <CancelOrder :open="asking === 'cancel'" :order="order" @close="asking = null" />
      <ResolveOrder :open="asking === 'verify'" :order="order" @close="asking = null" />
    </DialogContent>
  </Dialog>
</template>
