<script setup lang="ts">
import { useTemplateRef } from 'vue'
import { useHiddenRows } from '../hidden-rows'
import type { Order } from '../merge'
import type { OrderStatus } from '../operations'
import { STATUS_TEXT } from '../status-text'
import HiddenRows from './HiddenRows.vue'
import OrderCard from './OrderCard.vue'

/** `wide`: it has the whole width of the screen for itself. */
const props = defineProps<{ status: OrderStatus; orders: Order[]; count: number; timeOf: (order: Order) => string; wide?: boolean }>()
const emit = defineEmits<{ move: [event: MouseEvent, order: Order, to: OrderStatus] }>()

const box = useTemplateRef<HTMLElement>('box')
const hidden = useHiddenRows(box, () => props.orders)
</script>

<template>
  <section :aria-labelledby="`${status}-title`" class="flex min-w-0 flex-col lg:min-h-0">
    <div class="flex items-center gap-2 border-b-2 border-foreground pb-1 text-xl font-bold">
      <component :is="STATUS_TEXT[status].icon" aria-hidden="true" class="size-6 shrink-0" />
      <h3 :id="`${status}-title`" tabindex="-1" class="outline-none">{{ STATUS_TEXT[status].list }}</h3>
      <span class="ml-auto text-2xl tabular-nums">{{ count }}</span>
    </div>
    <div ref="box" class="relative -mx-1 grow px-1 lg:min-h-0 lg:basis-0 lg:overflow-y-auto">
      <ol v-if="orders.length > 0" :class="['grid items-start gap-3 py-2 md:max-lg:grid-cols-2', wide && 'lg:grid-cols-3']">
        <li
          v-for="order in orders"
          :id="`order-${order.id}`"
          :key="order.id"
          tabindex="-1"
          class="min-w-0 rounded-xl outline-none focus:ring-3 focus:ring-ring"
        >
          <OrderCard :order="order" :time="timeOf(order)" @move="(event, to) => emit('move', event, order, to)" />
        </li>
      </ol>
      <p v-else class="py-3 text-muted-foreground">Nessun ordine</p>
      <slot />
    </div>
    <HiddenRows v-bind="hidden" :words="['altro', 'altri']" class="hidden h-6 shrink-0 lg:flex" />
  </section>
</template>
