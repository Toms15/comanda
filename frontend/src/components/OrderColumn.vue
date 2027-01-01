<script setup lang="ts">
import { useTemplateRef } from 'vue'
import { ArrowDown, BellRing } from '@lucide/vue'
import { useHiddenRows } from '../hidden-rows'
import type { Order } from '../merge'
import type { OrderStatus } from '../operations'
import { formatSyncTime } from '../sync-text'
import type { Time } from '../preparation'
import { STATUS_TEXT } from '../status-text'
import CancelledCard from './CancelledCard.vue'
import HiddenRows from './HiddenRows.vue'
import OrderCard from './OrderCard.vue'

/** `title` if it is not the one of the status. `wide`: it has the whole width of the screen for itself. `unseen`: how many have arrived out of sight. `marked`: the new ones. */
const props = defineProps<{
  status: OrderStatus
  title?: string
  orders: Order[]
  count: number
  timeOf: (order: Order) => Time
  blocked: ReadonlySet<string>
  now: number
  unseen?: number
  marked?: ReadonlySet<string>
  wide?: boolean
}>()
const emit = defineEmits<{ move: [event: MouseEvent, order: Order, to: OrderStatus]; seen: [event: MouseEvent, order: Order] }>()

const box = useTemplateRef<HTMLElement>('box')
const hidden = useHiddenRows(box, () => props.orders)
</script>

<template>
  <section :aria-labelledby="`${status}-title`" class="flex min-w-0 flex-col lg:min-h-0">
    <div class="flex items-center gap-2 border-b-2 border-foreground pb-1 text-xl font-bold">
      <component :is="STATUS_TEXT[status].icon" aria-hidden="true" class="size-6 shrink-0" />
      <h3 :id="`${status}-title`" tabindex="-1" class="outline-none">{{ title ?? STATUS_TEXT[status].list }}</h3>
      <!-- Not read aloud: each new order already is. -->
      <p v-if="status === 'new'" data-unseen class="ml-auto text-base leading-6 whitespace-nowrap">
        <span v-if="unseen" class="flex items-center gap-1 rounded-full bg-foreground px-2.5 text-background">
          <ArrowDown aria-hidden="true" class="size-4" />{{ unseen }} {{ unseen === 1 ? 'arrivato' : 'arrivati' }}
        </span>
      </p>
      <span :class="['text-2xl tabular-nums', status !== 'new' && 'ml-auto']">{{ count }}</span>
    </div>
    <div ref="box" class="relative -mx-1 grow px-1 lg:min-h-0 lg:basis-0 lg:overflow-y-auto">
      <ol v-if="orders.length > 0" :class="['grid items-start gap-3 py-2 md:max-lg:grid-cols-2', wide && 'lg:grid-cols-3']">
        <li
          v-for="order in orders"
          :id="`order-${order.id}`"
          :key="order.id"
          tabindex="-1"
          class="relative min-w-0 rounded-xl outline-none focus:ring-3 focus:ring-ring"
        >
          <CancelledCard
            v-if="order.cancellation"
            :order="order"
            :time="formatSyncTime(order.cancellation.at, now)"
            :blocked="blocked.has(order.id)"
            @move="(event, to) => emit('move', event, order, to)"
            @seen="(event) => emit('seen', event, order)"
          />
          <OrderCard v-else :order="order" :time="timeOf(order)" :blocked="blocked.has(order.id)" @move="(event, to) => emit('move', event, order, to)" />
          <!-- On the edge of the card, which stays as large, and outside of its text and buttons. -->
          <span v-if="marked?.has(order.id) && order.status === 'new' && !order.cancellation" data-new class="pointer-events-none absolute inset-0 rounded-xl border-4 border-foreground">
            <span class="absolute -top-2.5 left-3 flex h-5 items-center gap-1 rounded-full bg-foreground px-2 text-base leading-5 font-bold text-background">
              <BellRing aria-hidden="true" class="size-4" />Nuovo
            </span>
          </span>
        </li>
      </ol>
      <p v-else class="py-3 text-muted-foreground">Nessun ordine</p>
      <slot />
    </div>
    <HiddenRows v-bind="hidden" :words="['altro', 'altri']" class="hidden h-6 shrink-0 lg:flex" />
  </section>
</template>
