<script setup lang="ts">
import { computed } from 'vue'
import { BellRing } from '@lucide/vue'
import type { CategoryOnSale } from '../on-sale'
import { useMinute } from '../minute'
import type { StockNews } from '../stock'
import { formatSyncTime } from '../sync-text'

const props = defineProps<{ news: StockNews | null; fresh: boolean; priceList: CategoryOnSale[] | undefined }>()

const now = useMinute()
const name = computed(() => props.priceList?.flatMap(({ products }) => products).find(({ id }) => id === props.news?.productId)?.name)
const text = computed(() => {
  const { news } = props
  if (!news) return ''
  if (news.kind !== 'state') {
    if (news.kind === 'correction') return `carico corretto, ${-news.quantity} in meno`
    return news.quantity === 1 ? '1 pezzo pronto' : `${news.quantity} pezzi pronti`
  }
  if (news.status === 'available') return 'di nuovo disponibile'
  if (news.status === 'sold_out') return 'esaurito'
  return news.expected === null ? 'in rifacimento' : `in rifacimento, ${news.expected === 1 ? 'previsto 1' : `previsti ${news.expected}`}`
})
</script>

<template>
  <!-- Always as tall, even with nothing to say, so the products stay where they are. -->
  <p
    role="status"
    data-news
    :class="['flex h-8 shrink-0 items-center gap-1.5 rounded-md bg-background px-2 text-base leading-8 lg:mt-1', fresh && 'bg-note font-bold']"
  >
    <template v-if="news && name">
      <BellRing v-if="fresh" aria-hidden="true" class="size-5 shrink-0" />
      <span class="shrink-0 tabular-nums">{{ formatSyncTime(news.at, now) }}</span>
      <strong class="min-w-0 truncate">{{ name }}:</strong>
      <span class="shrink-0">{{ text }}</span>
    </template>
  </p>
</template>
