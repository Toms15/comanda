<script setup lang="ts">
import { ref, watch } from 'vue'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import type { Shortage } from '../stock'

/** Its buttons wait whenever there is something new to read: a finger may still be tapping on what was there before. */
const SETTLE_MS = 500

const props = defineProps<{ open: boolean; shortages: Shortage[] }>()
const emit = defineEmits<{ force: []; close: [] }>()

const settling = ref(false)
let timer: ReturnType<typeof setTimeout> | undefined
watch(
  // Also when it asks about something else without closing.
  () => [props.open, props.shortages] as const,
  ([open]) => {
    clearTimeout(timer)
    settling.value = open
    if (open) timer = setTimeout(() => (settling.value = false), SETTLE_MS)
  },
)

const wantedText = ({ wanted }: Shortage) => (wanted === 1 ? 'ne serve 1' : `ne servono ${wanted}`)
const leftText = ({ left, state }: Shortage) =>
  state.status === 'sold_out' ? "l'operatore dice che è esaurito" : (left === 0 ? 'non ne resta nessuno' : left === 1 ? 'ne resta 1' : `ne restano ${left}`)
const comingText = ({ state: { status, expected } }: Shortage) =>
  status !== 'reworking' ? '' : expected === null ? ' È in rifacimento.' : ` È in rifacimento, ${expected === 1 ? 'previsto 1 pezzo' : `previsti ${expected} pezzi`}.`
</script>

<template>
  <Dialog :open="open" @update:open="!settling && emit('close')">
    <DialogContent :aria-describedby="undefined" :show-close-button="false" @interact-outside.prevent>
      <DialogHeader>
        <DialogTitle>Scorta finita: vendere lo stesso?</DialogTitle>
      </DialogHeader>
      <ul class="flex flex-col gap-1 text-xl leading-tight">
        <li v-for="shortage in shortages" :key="shortage.productId" class="wrap-anywhere">
          <strong>{{ shortage.name }}</strong>: {{ wantedText(shortage) }}, {{ leftText(shortage) }}.{{ comingText(shortage) }}
        </li>
      </ul>
      <p>Avvisa il cliente che dovrà aspettare.</p>
      <DialogFooter :inert="settling">
        <Button type="button" variant="outline" size="lg" class="touch-manipulation" @click="emit('close')">Annulla</Button>
        <Button type="button" size="lg" class="touch-manipulation" @click="emit('force')">Vendi lo stesso</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
