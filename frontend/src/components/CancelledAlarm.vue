<script setup lang="ts">
import { computed } from 'vue'
import { Ban } from '@lucide/vue'
import { Button } from '@/components/ui/button'
import type { Order } from '../merge'
import type { UnknownCancelled } from '../local-store'
import { useSettling } from '../settling'

/** The cancelled orders the operator has not confirmed to have seen, wherever they are, also if they have never arrived: always in sight, until there are none. */
const props = defineProps<{ orders: (Order | UnknownCancelled)[] }>()
const emit = defineEmits<{ show: [order: Order | UnknownCancelled] }>()
const first = computed(() => props.orders[0])
/** On a small screen it comes over the orders, maybe under a finger. */
const settling = useSettling(() => props.orders.length > 0)
</script>

<template>
  <div v-if="first" :inert="settling" class="flex shrink-0 items-center gap-3 rounded-xl bg-destructive p-3 text-white lg:flex-col lg:items-stretch lg:gap-2">
    <div class="flex min-w-0 grow items-center gap-2">
      <Ban aria-hidden="true" class="size-9 shrink-0" />
      <p class="min-w-0 text-xl leading-tight font-bold">
        {{ orders.length === 1 ? '1 annullato' : `${orders.length} annullati` }}
        <span class="block truncate text-lg">n. {{ first.number }} {{ first.customer }}</span>
      </p>
    </div>
    <Button type="button" variant="outline" class="touch-manipulation border-2 border-white text-foreground" @click="emit('show', first)">
      Guarda<span class="sr-only"> il n. {{ first.number }}, annullato</span>
    </Button>
  </div>
</template>
