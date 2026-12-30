<script setup lang="ts">
import { computed } from 'vue'
import { TriangleAlert } from '@lucide/vue'
import type { Order } from '../merge'
import { isOpen } from '../open-orders'
import { STATUS_TEXT } from '../status-text'

/** Who already has the number, on one line. Without anybody it says what is in the slot. */
const props = defineProps<{ owners: Order[] }>()
const waiting = computed(() => props.owners.some(isOpen))
const stateOf = ({ status }: Order) => STATUS_TEXT[status].name.toLowerCase()
</script>

<template>
  <p aria-live="polite" :class="['flex h-5 min-w-0 items-center gap-1.5 text-base leading-5 whitespace-nowrap', waiting ? 'font-bold' : 'text-muted-foreground']">
    <TriangleAlert v-if="waiting" aria-hidden="true" class="size-5 shrink-0" />
    <span v-if="owners.length > 1" class="truncate">{{ owners.length }} ordini ancora aperti con questo numero</span>
    <template v-else-if="owners[0]">
      <span class="shrink-0">{{ waiting ? 'È di' : 'Era di' }}</span>
      <span class="min-w-0 truncate">{{ owners[0].customer }}</span>
      <span class="-ml-1.5 shrink-0">, {{ stateOf(owners[0]) }}</span>
    </template>
    <span v-else class="truncate"><slot /></span>
  </p>
</template>
