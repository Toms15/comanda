<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { BellRing } from '@lucide/vue'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { useLocalStore } from '../injection'
import { useLive } from '../live'
import { formatSyncTime } from '../sync-text'

const store = useLocalStore()
const orders = useLive(store.orders)

/** Orders arrived while this screen is open: the operator has not said yet to have noticed them. */
const unseen = ref(new Set<string>())
/** Those just noticed: they stay marked until the next ones. */
const justSeen = ref(new Set<string>())
watch(orders, (now, before) => {
  if (!now || !before) return
  const known = new Set(before.map(({ id }) => id))
  const arrived = now.filter(({ id }) => !known.has(id)).map(({ id }) => id)
  if (arrived.length > 0) unseen.value = new Set([...unseen.value, ...arrived])
})
const news = computed(() => {
  const numbers = (orders.value ?? []).filter(({ id }) => unseen.value.has(id)).map(({ number }) => `n. ${number}`)
  if (numbers.length === 0) return null
  return numbers.length === 1 ? `Nuovo ordine: ${numbers[0]}` : `${numbers.length} nuovi ordini, dal ${numbers[0]}`
})

async function show() {
  const first = orders.value?.find(({ id }) => unseen.value.has(id))
  justSeen.value = unseen.value
  unseen.value = new Set()
  await nextTick()
  const card = first && document.getElementById(`order-${first.id}`)
  card?.scrollIntoView({ block: 'center' })
  card?.focus({ preventScroll: true })
}
</script>

<template>
  <section aria-labelledby="orders-title" class="mb-6">
    <h2 id="orders-title" class="mb-4 text-2xl font-bold">Ordini</h2>
    <!-- New orders are at the end of the list, maybe out of sight. -->
    <div role="status" class="sticky top-4 z-10">
      <div
        v-if="news"
        class="mb-4 flex animate-in flex-wrap items-center gap-x-6 gap-y-2 rounded-xl border-2 border-primary bg-primary px-5 py-3 text-primary-foreground shadow-lg fade-in slide-in-from-top-4"
      >
        <BellRing aria-hidden="true" class="size-8 shrink-0" />
        <strong class="grow text-2xl">{{ news }}</strong>
        <Button type="button" variant="secondary" size="lg" @click="show">Mostra</Button>
      </div>
    </div>

    <ol v-if="orders?.length" class="grid items-start gap-4 md:grid-cols-2 xl:grid-cols-3">
      <li v-for="order in orders" :id="`order-${order.id}`" :key="order.id" tabindex="-1" class="rounded-xl outline-none focus:ring-3 focus:ring-ring">
        <Card :class="['gap-3 py-4', unseen.has(order.id) || justSeen.has(order.id) ? 'border-2 border-primary' : '']">
          <CardHeader class="px-4">
            <CardTitle class="flex items-center gap-3">
              <span class="text-4xl tabular-nums"><span class="sr-only">Ordine </span>{{ order.number }}</span>
              <Badge v-if="unseen.has(order.id) || justSeen.has(order.id)" class="bg-primary font-bold text-primary-foreground">
                Nuovo
              </Badge>
              <time :datetime="new Date(order.confirmedAt).toISOString()" class="ml-auto text-lg font-normal tabular-nums">
                {{ formatSyncTime(order.confirmedAt, Date.now()) }}
              </time>
            </CardTitle>
            <p class="text-2xl leading-tight font-semibold wrap-anywhere">{{ order.customer }}</p>
          </CardHeader>
          <CardContent class="px-4">
            <ul class="divide-y border-t text-xl">
              <li v-for="(line, index) in order.lines" :key="index" class="flex gap-3 py-2">
                <strong class="shrink-0 tabular-nums">{{ line.quantity }} ×</strong>
                <span class="min-w-0 wrap-anywhere">{{ line.name }}</span>
              </li>
            </ul>
          </CardContent>
        </Card>
      </li>
    </ol>
    <Empty v-else-if="orders">
      <EmptyHeader>
        <EmptyTitle>Nessun ordine</EmptyTitle>
        <EmptyDescription>Gli ordini confermati dalla cassa arrivano qui da soli.</EmptyDescription>
      </EmptyHeader>
    </Empty>
  </section>
</template>
