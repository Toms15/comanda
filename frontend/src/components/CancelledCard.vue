<script setup lang="ts">
import { computed } from 'vue'
import { Ban } from '@lucide/vue'
import { Button } from '@/components/ui/button'
import { Card, CardTitle } from '@/components/ui/card'
import type { Order } from '../merge'
import type { OrderStatus } from '../operations'

/** In the place of the card of an order that has been cancelled. `time` is when. `blocked`: a tap would not count now. */
const props = defineProps<{ order: Order; time: string; blocked: boolean }>()
const emit = defineEmits<{ move: [event: MouseEvent, to: OrderStatus]; seen: [event: MouseEvent] }>()

const delivered = computed(() => props.order.status === 'delivered')
const seen = computed(() => props.order.cancellation!.seen)
const instruction = computed(() => {
  if (delivered.value) return 'Era già stato consegnato'
  return props.order.status === 'ready' ? 'Non consegnarlo' : 'Non prepararlo'
})
</script>

<template>
  <!-- A thick border, an icon and a word, and the products struck through: never the colour alone. -->
  <Card :class="['gap-2 px-3 py-3', seen ? 'border-2 border-input' : 'border-4 border-destructive']">
    <div :class="['-mx-3 -mt-3 flex items-center gap-2 px-3 py-2', seen ? 'rounded-t-[calc(var(--radius-xl)-2px)] bg-muted' : 'rounded-t-[calc(var(--radius-xl)-4px)] bg-destructive text-white']">
      <Ban aria-hidden="true" class="size-9 shrink-0" />
      <p class="min-w-0 text-2xl leading-none font-bold">Annullato<span class="block pt-1 text-lg leading-tight">{{ instruction }}</span></p>
    </div>
    <div class="flex flex-wrap items-center justify-between gap-x-3">
      <CardTitle as="h4" class="text-4xl leading-none tabular-nums"><span class="sr-only">Ordine </span>{{ order.number }}</CardTitle>
      <p class="text-lg leading-tight font-semibold whitespace-nowrap tabular-nums"><span class="sr-only">Annullato </span>{{ time }}</p>
    </div>
    <p class="text-2xl leading-tight font-semibold wrap-anywhere">{{ order.customer }}</p>
    <p v-if="order.cancellation!.reason" class="text-lg leading-tight wrap-anywhere"><strong>Motivo:</strong> {{ order.cancellation!.reason }}</p>
    <ul class="divide-y border-t text-xl leading-tight text-muted-foreground line-through">
      <li v-for="(line, index) in order.lines" :key="index" class="flex gap-2 py-1.5">
        <strong class="shrink-0 tabular-nums">{{ line.quantity }} ×</strong>
        <span class="min-w-0 wrap-anywhere">{{ line.name }}</span>
      </li>
    </ul>
    <div class="flex gap-3">
      <Button
        type="button"
        variant="outline"
        :class="['min-h-14 min-w-0 touch-manipulation px-2 text-base leading-tight whitespace-normal', seen ? 'grow' : 'basis-1/2']"
        :aria-disabled="blocked || undefined"
        @click="emit('move', $event, delivered ? 'ready' : 'delivered')"
      >
        <span>{{ delivered ? 'Non è vero, è ancora qui' : "L'ho già consegnato" }}<span class="sr-only"> (n. {{ order.number }})</span></span>
      </Button>
      <Button v-if="!seen" type="button" size="lg" class="min-w-0 grow touch-manipulation px-2" :aria-disabled="blocked || undefined" @click="emit('seen', $event)">
        <span>Ho visto<span class="sr-only"> che il n. {{ order.number }} è annullato</span></span>
      </Button>
    </div>
  </Card>
</template>
