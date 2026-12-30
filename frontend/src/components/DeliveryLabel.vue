<script setup lang="ts">
import type { Delivery } from '../delivery'
import { DELIVERY_TEXT } from '../status-text'

defineProps<{ delivery: Delivery }>()
</script>

<template>
  <span :class="['flex items-center gap-1.5 whitespace-nowrap', delivery === 'refused' && 'font-bold text-destructive']">
    <component :is="DELIVERY_TEXT[delivery].icon" aria-hidden="true" class="size-5 shrink-0" />{{ DELIVERY_TEXT[delivery].name }}
  </span>
</template>
