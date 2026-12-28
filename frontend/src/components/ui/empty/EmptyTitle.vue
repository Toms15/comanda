<script setup lang="ts">
import type { HTMLAttributes } from "vue"
import { cn } from "cn"

const props = defineProps<{
  class?: HTMLAttributes["class"]
}>()
</script>

<template>
  <div
    data-slot="empty-title"
    :class="cn('text-2xl font-bold compact:text-lg compact:font-medium tracking-tight', props.class)"
  >
    <slot />
  </div>
</template>
