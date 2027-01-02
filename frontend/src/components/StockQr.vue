<script setup lang="ts">
import { computed, ref } from 'vue'
import { CircleQuestionMark } from '@lucide/vue'
import { stockQrs, type StockOperation } from '../exchange-qr'
import QrWindow from './QrWindow.vue'

/**
 * For the cashier's camera: what the operator has said about the stock, and the cashier may still not have. What it holds is decided when
 * the window opens, or the QR would change while it is being read.
 */
const props = defineProps<{ operations: StockOperation[] }>()
const emit = defineEmits<{ close: [] }>()

const groups = stockQrs(props.operations)
const index = ref(0)
const isLast = computed(() => index.value >= groups.length - 1)
const products = new Set(props.operations.map(({ data }) => data.product_id)).size
const next = () => (isLast.value ? emit('close') : index.value++)
</script>

<template>
  <QrWindow
    :codes="groups[index] ?? []"
    :label="`QR delle scorte${groups.length > 1 ? `, gruppo ${index + 1} di ${groups.length}` : ''}`"
    :subject="String(index)"
    :done="isLast ? 'Fatto' : `Prossimo gruppo (${index + 2} di ${groups.length})`"
    @done="next"
    @close="emit('close')"
  >
    <template #title>
      <span class="block text-3xl leading-tight max-sm:text-2xl">Scorte per la cassa</span>
      <span v-if="groups.length > 1" class="mt-1 block text-2xl leading-tight tabular-nums">Gruppo {{ index + 1 }} di {{ groups.length }}</span>
    </template>
    <p class="leading-snug max-sm:text-base">La cassa apre <strong>«Ordini»</strong>, tocca <strong>«Scansiona QR»</strong> e inquadra questo codice. Se non si legge, alza la luminosità dello schermo.</p>
    <p class="leading-snug max-sm:text-base">
      Contiene carichi, stati e conteggi di {{ products === 1 ? '1 prodotto' : `${products} prodotti` }}. Farlo leggere due volte non conta nulla due volte.
    </p>
    <p role="status" class="flex min-h-14 items-center gap-2 leading-snug font-semibold max-sm:min-h-11 max-sm:text-base">
      <CircleQuestionMark aria-hidden="true" class="size-6 shrink-0" />Da qui non si sa se è stato letto: chiedilo alla cassa.
    </p>
  </QrWindow>
</template>
