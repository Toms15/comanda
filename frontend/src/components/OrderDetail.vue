<script setup lang="ts">
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { totalCents } from '../cart'
import type { TrackedOrder } from '../delivery'
import { useMinute } from '../minute'
import { formatPrice } from '../money'
import { DELIVERY_TEXT, STATUS_TEXT } from '../status-text'
import { formatSyncTime } from '../sync-text'
import DeliveryLabel from './DeliveryLabel.vue'
import OrderNote from './OrderNote.vue'

/** Kept while the window goes away. */
defineProps<{ open: boolean; order: TrackedOrder | undefined }>()
const emit = defineEmits<{ close: [] }>()
const now = useMinute()
</script>

<template>
  <Dialog :open="open && !!order" @update:open="emit('close')">
    <DialogContent v-if="order" :aria-describedby="undefined" class="sm:max-w-xl">
      <DialogHeader>
        <DialogTitle class="wrap-anywhere">
          <span class="block text-5xl leading-none tabular-nums">n. {{ order.number }}</span>
          {{ ' ' }}<span class="mt-2 block text-3xl leading-tight">{{ order.customer }}</span>
        </DialogTitle>
      </DialogHeader>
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
          <span v-if="DELIVERY_TEXT[order.delivery].advice" class="block text-base leading-snug font-normal">{{ DELIVERY_TEXT[order.delivery].advice }}</span>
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
      <DialogFooter>
        <Button type="button" variant="outline" size="lg" @click="emit('close')">Chiudi</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
