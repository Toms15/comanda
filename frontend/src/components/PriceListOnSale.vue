<script setup lang="ts">
import { computed } from 'vue'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { useLocalStore } from '../injection'
import { useLive } from '../live'
import { formatPrice } from '../money'

const store = useLocalStore()
const categories = useLive(store.priceList)
const state = useLive(store.syncState)
const received = computed(() => state.value && state.value.syncedAt !== null)
</script>

<template>
  <section aria-labelledby="price-list-title" class="mb-6">
    <h2 id="price-list-title" class="mb-4 text-2xl font-bold">Listino</h2>
    <div v-if="categories?.length" class="grid items-start gap-6 md:grid-cols-2">
      <Card v-for="category in categories" :key="category.id">
        <CardHeader>
          <CardTitle>{{ category.name }}</CardTitle>
        </CardHeader>
        <CardContent>
          <ul class="divide-y text-xl">
            <li v-for="product in category.products" :key="product.id" class="flex items-baseline justify-between gap-4 py-3">
              <span class="min-w-0 wrap-break-word">{{ product.name }}</span>
              <strong class="shrink-0 tabular-nums">{{ formatPrice(product.priceCents) }} €</strong>
            </li>
          </ul>
        </CardContent>
      </Card>
    </div>
    <Empty v-else-if="categories && state">
      <EmptyHeader>
        <EmptyTitle>{{ received ? 'Nessun prodotto in vendita' : 'Listino non ancora ricevuto' }}</EmptyTitle>
        <EmptyDescription>
          {{
            received
              ? "Il listino si prepara nell'area admin e arriva qui da solo."
              : 'Arriva da solo appena il server risponde. Serve la rete solo la prima volta.'
          }}
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  </section>
</template>
