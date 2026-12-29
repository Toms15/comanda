<script setup lang="ts">
import { computed } from 'vue'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { countOf, type Line } from '../cart'
import { useLocalStore } from '../injection'
import { useLive } from '../live'
import { formatPrice } from '../money'
import type { CategoryOnSale, Product } from '../on-sale'

/** The price list comes from the same place as the prices in the cart, so the two never disagree. */
defineProps<{ categories: CategoryOnSale[] | undefined; lines: Line[] }>()
const emit = defineEmits<{ add: [product: Product] }>()

const store = useLocalStore()
const state = useLive(store.syncState)
const received = computed(() => state.value && state.value.syncedAt !== null)
</script>

<template>
  <div>
    <section v-for="category in categories" :key="category.id" :aria-labelledby="`category-${category.id}`" class="mb-6">
      <h2 :id="`category-${category.id}`" class="mb-3 text-2xl font-bold wrap-break-word">{{ category.name }}</h2>
      <ul class="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
        <li v-for="product in category.products" :key="product.id">
          <button
            type="button"
            :class="[
              'flex h-full min-h-28 w-full touch-manipulation flex-col justify-between gap-2 rounded-xl border-2 bg-card p-3 text-left shadow-sm outline-none select-none',
              'focus-visible:ring-3 focus-visible:ring-ring focus-visible:ring-offset-2 active:bg-muted',
              countOf(lines, product.id) > 0 ? 'border-primary' : 'border-input',
            ]"
            @click="emit('add', product)"
          >
            <span class="flex w-full items-start justify-between gap-2">
              <span class="min-w-0 text-xl leading-tight font-semibold hyphens-auto wrap-anywhere">{{ product.name }}</span>
              <span
                v-if="countOf(lines, product.id) > 0"
                class="min-w-9 shrink-0 rounded-full bg-primary px-2 text-center text-xl leading-9 font-bold text-primary-foreground tabular-nums"
              >
                {{ countOf(lines, product.id) }}<span class="sr-only"> nel carrello,</span>
              </span>
            </span>
            <!-- The price leaves the rest of the row free. -->
            <span class="flex w-full items-baseline justify-between gap-2">
              <strong class="text-2xl tabular-nums">{{ formatPrice(product.priceCents) }} €</strong>
            </span>
          </button>
        </li>
      </ul>
    </section>
    <Empty v-if="categories?.length === 0 && state">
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
  </div>
</template>
