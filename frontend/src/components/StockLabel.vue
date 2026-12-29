<script setup lang="ts">
import { computed } from 'vue'
import { TriangleAlert } from '@lucide/vue'
import type { ProductOnSale } from '../on-sale'
import { availability } from '../stock'

const props = defineProps<{ product: ProductOnSale; inCart: number }>()
const now = computed(() => availability(props.product, props.inCart))
/** What always fits in the room there is: long numbers go without the unit, and the longest are smaller. */
const size = computed(() => {
  const digits = 'left' in now.value ? String(now.value.left).length : 0
  const low = now.value.state === 'low'
  return { unit: digits <= (low ? 2 : 3), number: low && digits > 3 ? 'text-base' : 'text-xl' }
})
</script>

<template>
  <!-- Always there and as wide, even with nothing to say: nothing around it moves when the stock changes. -->
  <span data-stock class="ml-auto flex h-7 w-21 justify-end text-base leading-7 font-bold whitespace-nowrap">
    <span v-if="now.state === 'sold-out'" class="rounded-md bg-destructive px-1.5 text-white">Esaurito</span>
    <span v-else-if="now.state === 'low'" class="inline-flex items-center gap-0.5 rounded-md border border-foreground bg-note px-1">
      <TriangleAlert aria-hidden="true" class="size-4 shrink-0" />
      <span class="sr-only">Quasi finito, </span><span :class="['leading-6.5 tabular-nums', size.number]">{{ now.left }}</span><span :class="!size.unit && 'sr-only'">&nbsp;pz</span>
    </span>
    <span v-else-if="now.state === 'available'" class="px-1.5"><span :class="['leading-7 tabular-nums', size.number]">{{ now.left }}</span><span :class="!size.unit && 'sr-only'">&nbsp;pz</span></span>
  </span>
</template>
