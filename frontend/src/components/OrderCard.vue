<script setup lang="ts">
import { computed } from 'vue'
import { CircleCheck, Hourglass, Undo2 } from '@lucide/vue'
import { Button } from '@/components/ui/button'
import { Card, CardTitle } from '@/components/ui/card'
import type { Order } from '../merge'
import type { OrderStatus } from '../operations'
import { nextStatus, previousStatus, type Time } from '../preparation'
import { STATUS_TEXT } from '../status-text'
import OrderNote from './OrderNote.vue'

/** `time` is how long the customer has been waiting or, once delivered, when that was. `blocked`: a tap would not count now. */
const props = defineProps<{ order: Order; time: Time; blocked: boolean }>()
const emit = defineEmits<{ move: [event: MouseEvent, to: OrderStatus] }>()

const next = computed(() => nextStatus(props.order.status))
const previous = computed(() => previousStatus(props.order.status))
</script>

<template>
  <Card class="gap-2 px-3 py-3">
    <div class="flex flex-wrap items-center justify-between gap-x-3">
      <CardTitle as="h4" class="text-4xl leading-none tabular-nums"><span class="sr-only">Ordine </span>{{ order.number }}</CardTitle>
      <p class="flex items-center gap-1 text-lg leading-tight font-semibold whitespace-nowrap tabular-nums">
        <component :is="next ? Hourglass : CircleCheck" aria-hidden="true" class="size-5 shrink-0" />
        <span class="sr-only">{{ next ? 'In attesa da' : 'Consegnato:' }} {{ time.spoken }}</span>
        <span aria-hidden="true">{{ time.text }}</span>
      </p>
    </div>
    <p class="text-2xl leading-tight font-semibold wrap-anywhere">{{ order.customer }}</p>
    <OrderNote v-if="order.note" :note="order.note" />
    <ul class="divide-y border-t text-xl leading-tight">
      <li v-for="(line, index) in order.lines" :key="index" class="flex gap-2 py-1.5">
        <strong class="shrink-0 tabular-nums">{{ line.quantity }} ×</strong>
        <span class="min-w-0 wrap-anywhere">{{ line.name }}</span>
      </li>
    </ul>
    <!-- The way back is on the left and smaller: the finger that goes on is always on the right. -->
    <div class="flex gap-3">
      <Button
        v-if="previous"
        type="button"
        variant="outline"
        :class="['min-h-14 touch-manipulation', next ? 'px-3' : 'grow']"
        :aria-label="`Riporta il n. ${order.number} in «${STATUS_TEXT[previous].list}»`"
        :aria-disabled="blocked || undefined"
        @click="emit('move', $event, previous)"
      >
        <Undo2 aria-hidden="true" class="size-6" />
        <template v-if="!next">Riporta in «{{ STATUS_TEXT[previous].list }}»</template>
      </Button>
      <Button
        v-if="next"
        type="button"
        size="lg"
        class="min-w-0 grow touch-manipulation px-2"
        :aria-disabled="blocked || undefined"
        @click="emit('move', $event, next)"
      >
        <span>{{ STATUS_TEXT[order.status].action }}<span class="sr-only"> il n. {{ order.number }}</span></span>
      </Button>
    </div>
  </Card>
</template>
