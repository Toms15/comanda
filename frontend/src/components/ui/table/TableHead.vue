<script setup lang="ts">
import type { HTMLAttributes } from "vue"
import { cn } from "cn"

const props = defineProps<{
  class?: HTMLAttributes["class"]
}>()
</script>

<template>
  <th
    data-slot="table-head"
    :class="cn('text-foreground h-12 px-3 text-base compact:h-10 compact:text-sm text-left align-middle font-medium whitespace-nowrap', props.class)"
  >
    <slot />
  </th>
</template>
