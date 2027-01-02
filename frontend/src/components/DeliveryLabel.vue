<script setup lang="ts">
import { QrCode } from '@lucide/vue'
import type { Delivery } from '../delivery'
import { DELIVERY_TEXT } from '../status-text'

/** `offer`: the operator does not have the order, and its QR has still to be shown or has already been. */
defineProps<{ delivery: Delivery; offer?: 'to-show' | 'shown' | null }>()
</script>

<template>
  <!-- As tall as without. -->
  <span v-if="offer === 'to-show'" class="-my-0.5 flex items-center gap-1.5 self-start rounded-md border-2 border-foreground bg-note px-1.5 font-bold whitespace-nowrap">
    <QrCode aria-hidden="true" class="size-5 shrink-0" />{{ DELIVERY_TEXT[delivery].short ?? DELIVERY_TEXT[delivery].name }}: mostra QR
  </span>
  <span v-else :class="['flex items-center gap-1.5 whitespace-nowrap', delivery === 'refused' && 'font-bold text-destructive']">
    <component :is="DELIVERY_TEXT[delivery].icon" aria-hidden="true" class="size-5 shrink-0" />{{ offer ? `${DELIVERY_TEXT[delivery].short ?? DELIVERY_TEXT[delivery].name}: QR mostrato` : DELIVERY_TEXT[delivery].name }}
  </span>
</template>
