<script setup lang="ts">
import { ArrowDown, ArrowUp } from '@lucide/vue'

/** `words` are for one row and for more. */
withDefaults(defineProps<{ above: number; below: number; words?: [one: string, more: string] }>(), { words: () => ['altra', 'altre'] })
</script>

<template>
  <p class="flex justify-between gap-3 text-base leading-6 font-bold">
    <span v-if="above" class="flex items-center gap-1">
      <ArrowUp aria-hidden="true" class="size-5" />{{ above }} {{ words[above === 1 ? 0 : 1] }} sopra
    </span>
    <span v-if="below" class="ml-auto flex items-center gap-1">
      <ArrowDown aria-hidden="true" class="size-5" />{{ below }} {{ words[below === 1 ? 0 : 1] }} sotto
    </span>
  </p>
</template>
