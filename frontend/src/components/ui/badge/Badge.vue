<script setup lang="ts">
import type { HTMLAttributes } from "vue"
import { cn } from "cn"

const props = defineProps<{
  class?: HTMLAttributes["class"]
}>()
</script>

<template>
  <span
    data-slot="badge"
    :class="cn('text-foreground inline-flex w-fit shrink-0 items-center justify-center rounded-full border px-2.5 py-0.5 text-base font-medium whitespace-nowrap compact:px-2 compact:text-xs', props.class)"
  >
    <slot />
  </span>
</template>
