<script setup lang="ts">
import { BellRing } from '@lucide/vue'
import type { Order } from '../merge'

/** The orders just arrived, in large: read aloud elsewhere. */
defineProps<{ orders: Order[] }>()
</script>

<template>
  <div v-if="orders[0]" aria-hidden="true" data-new-order-notice class="flex shrink-0 items-center gap-2 rounded-xl border-4 border-foreground bg-note p-2">
    <BellRing class="size-9 shrink-0" />
    <p class="min-w-0 text-xl leading-tight font-bold">
      {{ orders.length === 1 ? 'Nuovo ordine' : `${orders.length} nuovi ordini` }}
      <span class="block truncate text-lg tabular-nums">{{ orders.length === 1 ? `n. ${orders[0].number} ${orders[0].customer}` : orders.map(({ number }) => number).join(', ') }}</span>
    </p>
  </div>
</template>
