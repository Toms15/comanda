<script setup lang="ts">
import type { HTMLAttributes } from "vue"
import { cn } from "cn"

const props = defineProps<{
  class?: HTMLAttributes["class"]
}>()
</script>

<template>
  <div
    data-slot="dialog-footer"
    :class="cn('bg-background sticky -bottom-6 -mx-6 -mb-6 flex flex-wrap justify-end gap-2 px-6 pt-2 pb-6', props.class)"
  >
    <slot />
  </div>
</template>
