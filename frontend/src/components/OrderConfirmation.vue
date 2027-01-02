<script setup lang="ts">
import { computed, onMounted, useTemplateRef } from 'vue'
import { CircleCheck, QrCode } from '@lucide/vue'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { totalCents } from '../cart'
import { useLocalStore, useOffers } from '../injection'
import { useLive } from '../live'
import type { NewOrder } from '../local-store'
import { formatPrice } from '../money'
import ChangeCalculator from './ChangeCalculator.vue'
import DeliveryLabel from './DeliveryLabel.vue'
import OrderNote from './OrderNote.vue'

const props = defineProps<{ order: NewOrder; settling: boolean }>()
const emit = defineEmits<{ next: [] }>()
const received = defineModel<number | null>('received', { required: true })

const store = useLocalStore()
const delivery = useLive(() => store.delivery(props.order.id))

const { toShow, show } = useOffers()
const offered = computed(() => toShow.value.some(({ id }) => id === props.order.id))

const summary = useTemplateRef<HTMLElement>('summary')
onMounted(() => summary.value?.focus())
</script>

<template>
  <section aria-labelledby="confirmed-title" class="mb-6 grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-2 lg:items-start">
    <Card class="border-4 border-success">
      <CardContent>
        <div ref="summary" tabindex="-1" class="flex flex-col gap-3 outline-none">
          <h2 id="confirmed-title" class="flex items-center gap-3 text-2xl font-bold text-success">
            <CircleCheck aria-hidden="true" class="size-8 shrink-0" /> Ordine confermato
          </h2>
          <p class="text-8xl leading-none font-bold tabular-nums">n. {{ order.number }}</p>
          <p class="text-5xl leading-tight font-bold wrap-anywhere">{{ order.customer }}</p>
          <OrderNote v-if="order.note" :note="order.note" />
          <!-- Only to be looked at: nobody has to wait for it. -->
          <p class="h-7"><DeliveryLabel v-if="delivery" :delivery="delivery" /></p>
        </div>
        <!-- Always there, so that nothing moves when it is needed. -->
        <Button type="button" variant="outline" size="lg" :class="['mt-3 w-full touch-manipulation border-2', offered && 'border-foreground bg-note hover:bg-note']" :inert="settling" @click="show(order.id)">
          <QrCode aria-hidden="true" />Mostra QR all'operatore
        </Button>
      </CardContent>
    </Card>

    <Card>
      <CardContent class="flex flex-col gap-6" :inert="settling">
        <p class="flex items-baseline justify-between gap-4 text-2xl font-semibold">
          <span>Totale</span>
          <strong class="text-5xl tabular-nums">{{ formatPrice(totalCents(order.lines)) }} €</strong>
        </p>
        <ChangeCalculator v-model="received" :total="totalCents(order.lines)" large />
        <Button type="button" size="lg" class="min-h-16 touch-manipulation text-2xl" @click="emit('next')">Nuovo ordine</Button>
      </CardContent>
    </Card>
  </section>
</template>
