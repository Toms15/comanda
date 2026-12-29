<script setup lang="ts">
import { useTemplateRef } from 'vue'
import { useHiddenRows } from '../hidden-rows'
import type { ToPrepare } from '../preparation'
import HiddenRows from './HiddenRows.vue'

const props = defineProps<{ products: ToPrepare[] }>()

const box = useTemplateRef<HTMLElement>('box')
const hidden = useHiddenRows(box, () => props.products)
</script>

<template>
  <section aria-labelledby="totals-title" class="flex min-w-0 flex-col rounded-xl bg-muted p-3 lg:min-h-0">
    <h3 id="totals-title" class="text-xl leading-tight font-bold">Da preparare</h3>
    <p class="mb-1 text-base leading-tight text-muted-foreground">Nuovi e in preparazione</p>
    <div ref="box" class="relative grow lg:min-h-0 lg:basis-0 lg:overflow-y-auto">
      <ul v-if="products.length > 0" class="divide-y divide-input border-t border-input">
        <li v-for="product in products" :key="product.productId" class="flex items-baseline gap-2 py-1.5 text-lg leading-tight">
          <strong class="min-w-8 shrink-0 text-right text-2xl leading-none tabular-nums">{{ product.quantity }}</strong>
          <span class="sr-only">×</span>
          <span class="min-w-0 wrap-anywhere">{{ product.name }}</span>
        </li>
      </ul>
      <p v-else class="py-2">Niente da preparare</p>
    </div>
    <HiddenRows v-bind="hidden" :words="['altro', 'altri']" class="hidden h-6 shrink-0 lg:flex" />
  </section>
</template>
