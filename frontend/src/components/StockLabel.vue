<script setup lang="ts">
import { computed } from 'vue'
import { TriangleAlert } from '@lucide/vue'
import { availability, type Stock } from '../stock'

const props = defineProps<{ stock: Stock | null; inCart: number }>()
const now = computed(() => availability(props.stock, props.inCart))
</script>

<template>
  <!-- As wide as its longest text, whatever it says: nothing around it moves when the stock changes. -->
  <span v-if="now.state !== 'unlimited'" class="ml-auto inline-grid justify-items-end text-base leading-7 font-bold whitespace-nowrap *:col-start-1 *:row-start-1">
    <span aria-hidden="true" class="invisible px-1.5">Esaurito</span>
    <span v-if="now.state === 'sold-out'" class="rounded-md bg-destructive px-1.5 text-white">Esaurito</span>
    <span v-else-if="now.state === 'low'" class="inline-flex items-center gap-1 rounded-md border border-foreground bg-note px-1.5 leading-6.5">
      <TriangleAlert aria-hidden="true" class="size-4 shrink-0" />
      <span class="sr-only">Quasi finito, </span><span class="text-xl leading-6.5 tabular-nums">{{ now.left }}</span> pz
    </span>
    <span v-else class="px-1.5"><span class="text-xl leading-7 tabular-nums">{{ now.left }}</span> pz</span>
  </span>
</template>
