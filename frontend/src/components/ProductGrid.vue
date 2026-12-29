<script setup lang="ts">
import { computed } from 'vue'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { countOf, type Line } from '../cart'
import { useLocalStore } from '../injection'
import { useLive } from '../live'
import { formatPrice } from '../money'
import type { CategoryOnSale, ProductOnSale } from '../on-sale'
import type { Change } from '../stock'
import StockLabel from './StockLabel.vue'

/**
 * The price list comes from the same place as the prices in the cart, so the two never disagree. `changes` is what the
 * operator has just said.
 */
const props = defineProps<{ categories: CategoryOnSale[] | undefined; lines: Line[]; changes: Change[] }>()
const changeOf = (id: number) => props.changes.find(({ productId }) => productId === id)
const emit = defineEmits<{ add: [product: ProductOnSale] }>()

const store = useLocalStore()
const state = useLive(store.syncState)
const received = computed(() => state.value && state.value.syncedAt !== null)

const MARK = 'absolute -top-3 left-1.5 max-sm:-left-0.5 h-6 rounded-full border px-2 text-base leading-5.5 font-bold whitespace-nowrap tabular-nums max-[23rem]:px-1.5 max-[23rem]:text-sm max-[23rem]:leading-5.5 max-[23rem]:tracking-tight'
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
              'relative flex h-full min-h-28 w-full touch-manipulation flex-col justify-between gap-2 rounded-xl border-2 bg-card px-2.5 py-3 text-left shadow-sm outline-none select-none',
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
            <span class="flex w-full flex-wrap items-center justify-between gap-x-1">
              <strong class="text-xl tabular-nums sm:text-2xl">{{ formatPrice(product.priceCents) }} €</strong>
              <StockLabel :product="product" :in-cart="countOf(lines, product.id)" />
            </span>
            <!-- On the edge, in the gap between the products: it covers nothing, and nothing moves when it comes and goes. -->
            <span v-if="product.status === 'reworking'" data-mark :class="[MARK, 'border-foreground bg-note']">
              In rifacimento<template v-if="product.expected !== null">: {{ product.expected }}<span class="sr-only"> previsti</span></template>
            </span>
            <span
              v-else-if="changeOf(product.id)?.mark"
              data-mark
              :class="[MARK, changeOf(product.id)!.less ? 'border-foreground bg-note' : 'border-success bg-success text-white']"
            >
              {{ changeOf(product.id)!.mark }}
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
