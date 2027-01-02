<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import { ArrowLeft, QrCode } from '@lucide/vue'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useHiddenRows } from '../hidden-rows'
import type { StockOperation } from '../exchange-qr'
import { useLocalStore, useSync } from '../injection'
import { useLive } from '../live'
import type { ProductOnSale } from '../on-sale'
import { availability } from '../stock'
import HiddenRows from './HiddenRows.vue'
import ProductStock from './ProductStock.vue'
import StockQr from './StockQr.vue'

/** The second tap of a nervous finger must not choose what has come under it. */
const SETTLE_MS = 500

/**
 * `arrived`: the new orders nobody has seen, `cancelled` those cancelled. This covers them. `toPass`: what the cashier may
 * still not have.
 */
const props = defineProps<{ arrived: number; cancelled: number; toPass: StockOperation[] }>()
const open = defineModel<boolean>('open', { required: true })

const priceList = useLive(useLocalStore().priceList)
const chosen = ref<number | null>(null)
const product = computed(() => priceList.value?.flatMap(({ products }) => products).find(({ id }) => id === chosen.value))

const showingQr = ref(false)
const products = computed(() => new Set(props.toPass.map(({ data }) => data.product_id)).size)
const { status, cashier } = useSync()
/** The cashier will not have it from the server soon. */
const isCut = computed(() => {
  if (status.value !== 'online' && status.value !== 'waiting') return true
  return cashier.value.state === 'away' || cashier.value.state === 'never'
})

const settling = ref(false)
watch(open, (now) => {
  showingQr.value = false
  if (!now) return
  chosen.value = null
  settling.value = true
  setTimeout(() => (settling.value = false), SETTLE_MS)
})

const box = useTemplateRef<HTMLElement>('box')
const hidden = useHiddenRows(box, () => [priceList.value, product.value])

async function choose(id: number | null) {
  const last = chosen.value
  chosen.value = id
  await nextTick()
  // On a small screen what was pressed is gone.
  if (id !== null) document.getElementById('stock-title')?.focus({ preventScroll: true })
  else document.getElementById(`stock-${last}`)?.focus()
}

function note(item: ProductOnSale): string {
  if (item.status === 'reworking') return item.expected === null ? 'In rifacimento' : `In rifacimento: ${item.expected}`
  const { state } = availability(item, 0)
  return state === 'sold-out' ? 'Esaurito' : state === 'low' ? 'Quasi finito' : ''
}
</script>

<template>
  <Dialog v-model:open="open">
    <!-- Not closed by a tap outside: it may be the second one on what has just closed the correction above it. -->
    <DialogContent
      :aria-describedby="undefined"
      class="flex h-[calc(100dvh-2rem)] max-w-[calc(100%-1rem)] flex-col gap-3 p-4 sm:max-w-[min(64rem,calc(100%-2rem))]"
      @interact-outside.prevent
    >
      <DialogHeader class="flex-row items-center gap-3 pr-14">
        <DialogTitle class="text-2xl">Scorte</DialogTitle>
        <p role="status" class="text-base leading-6 whitespace-nowrap">
          <span v-if="cancelled" class="mr-2 rounded-full bg-destructive px-2.5 py-1 font-bold text-white">
            {{ cancelled }} {{ cancelled === 1 ? 'ordine annullato' : 'ordini annullati' }}
          </span>
          <span v-if="arrived" :class="cancelled && 'max-md:hidden'" class="rounded-full bg-foreground px-2.5 py-1 font-bold text-background">
            {{ arrived }} {{ arrived === 1 ? 'nuovo ordine' : 'nuovi ordini' }}
          </span>
        </p>
      </DialogHeader>

      <div :inert="settling" class="flex min-h-0 grow flex-col gap-5 md:grid md:grid-cols-[17rem_minmax(0,1fr)] lg:grid-cols-[21rem_minmax(0,1fr)]">
        <div :class="['flex min-h-0 flex-col max-md:grow', product && 'max-md:hidden']">
          <div ref="box" class="relative -mx-1 min-h-0 grow basis-0 overflow-y-auto px-1">
            <section v-for="category in priceList" :key="category.id" :aria-labelledby="`stock-category-${category.id}`" class="mb-3">
              <h3 :id="`stock-category-${category.id}`" class="mb-1 text-lg leading-tight font-bold wrap-anywhere">{{ category.name }}</h3>
              <ul class="flex flex-col gap-1.5">
                <li v-for="item in category.products" :key="item.id">
                  <button
                    :id="`stock-${item.id}`"
                    type="button"
                    :aria-pressed="item.id === chosen"
                    :class="[
                      'flex min-h-16 w-full touch-manipulation items-center justify-between gap-3 rounded-lg border-2 px-3 py-1.5 text-left leading-tight outline-none focus-visible:ring-3 focus-visible:ring-ring',
                      item.id === chosen ? 'border-primary bg-primary text-primary-foreground' : 'border-input bg-card active:bg-muted',
                    ]"
                    @click="choose(item.id)"
                  >
                    <span class="min-w-0">
                      <span class="block font-semibold wrap-anywhere">{{ item.name }}</span>
                      <!-- Its place is kept, so the products below never move. -->
                      <span :class="['mt-0.5 inline-block h-5.5 rounded-md bg-note px-1.5 text-base leading-5.5 font-bold text-foreground', !note(item) && 'invisible']">{{ note(item) }}</span>
                    </span>
                    <strong v-if="item.stock" class="shrink-0 text-2xl leading-none tabular-nums">{{ item.stock.quantity }}<span class="sr-only"> pezzi</span></strong>
                  </button>
                </li>
              </ul>
            </section>
            <p v-if="priceList?.length === 0" class="py-3">Nessun prodotto in vendita. Il listino arriva da solo dall'area admin.</p>
          </div>
          <HiddenRows v-bind="hidden" :words="['altro', 'altri']" class="h-6 shrink-0" />
          <!-- Always there, so that the products stay where they are. -->
          <Button type="button" variant="outline" :class="['mt-2 min-h-14 w-full shrink-0 touch-manipulation border-2 px-3', isCut && products > 0 && 'border-foreground bg-note hover:bg-note']" :disabled="products === 0" @click="showingQr = true">
            <QrCode aria-hidden="true" />QR per la cassa<span class="text-base font-normal tabular-nums">{{ products === 1 ? '1 prodotto' : `${products} prodotti` }}</span>
          </Button>
        </div>

        <div :class="['relative -mx-1 min-h-0 overflow-y-auto px-1 max-md:grow', !product && 'max-md:hidden']">
          <template v-if="product">
            <Button type="button" variant="outline" class="mb-3 touch-manipulation md:hidden" @click="choose(null)">
              <ArrowLeft aria-hidden="true" />Tutti i prodotti
            </Button>
            <ProductStock :key="product.id" :product="product" />
          </template>
          <p v-else-if="chosen !== null" class="py-3 text-xl">Questo prodotto non è più in vendita.</p>
          <p v-else class="py-3 text-xl text-muted-foreground">Scegli un prodotto.</p>
        </div>
      </div>
      <StockQr v-if="showingQr" :operations="toPass" @close="showingQr = false" />
    </DialogContent>
  </Dialog>
</template>
