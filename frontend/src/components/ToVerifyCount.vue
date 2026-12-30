<script setup lang="ts">
import { TriangleAlert } from '@lucide/vue'

/** On the corner of a button, which stays as it is: how many cancelled orders the cashier still has to verify. */
defineProps<{ count: number }>()
</script>

<template>
  <span v-if="count > 0" class="absolute -top-2 -right-2 z-1 flex h-6 min-w-6 items-center gap-0.5 rounded-full border-2 border-foreground bg-note px-1.5 text-base leading-none font-bold text-foreground tabular-nums">
    <TriangleAlert aria-hidden="true" class="size-4!" />{{ count }}<span class="sr-only"> da verificare</span>
  </span>
</template>
