<script setup lang="ts">
import type { HTMLAttributes } from "vue"
import { cn } from "cn"

const props = defineProps<{
  class?: HTMLAttributes["class"]
}>()
</script>

<template>
  <div
    role="alert"
    data-slot="field-error"
    :class="cn('text-destructive text-base font-semibold compact:text-sm compact:font-medium', props.class)"
  >
    <slot />
  </div>
</template>
