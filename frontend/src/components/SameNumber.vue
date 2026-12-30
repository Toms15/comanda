<script setup lang="ts">
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import type { Order } from '../merge'
import { useSettling } from '../settling'
import { STATUS_TEXT } from '../status-text'

/** `asked` are the ids of the orders in question, `orders` the same ones as they are now. */
const props = defineProps<{ open: boolean; number: number; asked: string[]; orders: Order[] }>()
const emit = defineEmits<{ accept: []; correct: []; close: [] }>()

const settling = useSettling(() => props.open, () => props.asked)
</script>

<template>
  <Dialog :open="open" @update:open="!settling && emit('close')">
    <DialogContent :aria-describedby="undefined" :show-close-button="false" @interact-outside.prevent>
      <DialogHeader>
        <DialogTitle>Il n. {{ number }} è di un altro ordine aperto</DialogTitle>
      </DialogHeader>
      <ul class="flex flex-col gap-1 text-xl leading-tight">
        <li v-for="order in orders" :key="order.id" class="flex items-center gap-2">
          <component :is="STATUS_TEXT[order.status].icon" aria-hidden="true" class="size-6 shrink-0" />
          <span class="min-w-0 wrap-anywhere"><strong>{{ order.customer }}</strong>: {{ STATUS_TEXT[order.status].name.toLowerCase() }}</span>
        </li>
      </ul>
      <p>Confronta il numero con quello stampato sul foglietto. Se lo usi lo stesso, due clienti aspettano con lo stesso numero.</p>
      <DialogFooter :inert="settling">
        <Button type="button" variant="outline" size="lg" class="touch-manipulation" @click="emit('accept')">Usa lo stesso</Button>
        <Button type="button" size="lg" class="touch-manipulation" @click="emit('correct')">Correggi il numero</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
