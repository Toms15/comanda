<script setup lang="ts">
import { ArrowDown, ArrowUp } from '@lucide/vue'

defineProps<{ above: number; below: number }>()
</script>

<template>
  <p class="flex justify-between gap-3 text-base leading-6 font-bold">
    <span v-if="above" class="flex items-center gap-1">
      <ArrowUp aria-hidden="true" class="size-5" />{{ above }} {{ above === 1 ? 'altra' : 'altre' }} sopra
    </span>
    <span v-if="below" class="ml-auto flex items-center gap-1">
      <ArrowDown aria-hidden="true" class="size-5" />{{ below }} {{ below === 1 ? 'altra' : 'altre' }} sotto
    </span>
  </p>
</template>
