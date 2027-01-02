<script setup lang="ts">
import { computed, ref } from 'vue'
import { Minus, Plus } from '@lucide/vue'
import { Button } from '@/components/ui/button'
import { drawQr } from '../qr-drawing'
import { REALISTIC_SIZE, TRIAL_SIZES, trialOrder } from '../trial-order'
import QrCode from './QrCode.vue'

const step = ref(TRIAL_SIZES.indexOf(REALISTIC_SIZE))
const products = computed(() => TRIAL_SIZES[step.value]!)

const code = computed(() => {
  const text = trialOrder(products.value)
  return { text, version: drawQr(text).version, bytes: new TextEncoder().encode(text).length.toLocaleString('it') }
})
</script>

<template>
  <div class="flex flex-col items-center gap-4 md:flex-row md:items-start md:justify-center md:gap-8">
    <QrCode :text="code.text" :label="`QR di prova con ${products} prodotti`" class="aspect-square w-full max-w-[calc(100dvh-13rem)] min-w-0 rounded-lg border max-md:max-w-[34rem]" />
    <div class="flex w-full flex-col gap-4 md:w-72 md:shrink-0">
      <div role="status">
        <p class="text-2xl font-bold">Misura {{ step + 1 }} di {{ TRIAL_SIZES.length }}</p>
        <p>
          {{ products === 1 ? '1 prodotto' : `${products} prodotti` }}, {{ code.bytes }} byte, versione
          {{ code.version }}
        </p>
        <p v-if="products === REALISTIC_SIZE" class="font-semibold">Ordine grande ma realistico</p>
      </div>
      <div class="flex gap-3">
        <Button type="button" variant="outline" class="flex-1" :disabled="step === 0" @click="step--">
          <Minus aria-hidden="true" />
          Riduci
        </Button>
        <Button
          type="button"
          variant="outline"
          class="flex-1"
          :disabled="step === TRIAL_SIZES.length - 1"
          @click="step++"
        >
          <Plus aria-hidden="true" />
          Aumenta
        </Button>
      </div>
      <p class="text-muted-foreground">Dati inventati. Alza al massimo la luminosità di questo schermo.</p>
    </div>
  </div>
</template>
