<script setup lang="ts">
import { BellRing } from '@lucide/vue'
import { useMinute } from '../minute'
import type { Change } from '../stock'
import { formatSyncTime } from '../sync-text'

/** `at`: when they got here. The clock of the operator may be wrong. */
defineProps<{ changes: Change[]; at: number; fresh: boolean }>()

const now = useMinute()
</script>

<template>
  <!-- Always as tall, even with nothing to say, so the products stay where they are. -->
  <p
    role="status"
    data-news
    :class="['flex h-8 shrink-0 items-center gap-1.5 rounded-md bg-background px-2 text-base leading-8 lg:mt-1', fresh && 'bg-note font-bold']"
  >
    <template v-if="changes[0]">
      <BellRing v-if="fresh" aria-hidden="true" class="size-5 shrink-0" />
      <span class="shrink-0 tabular-nums">{{ formatSyncTime(at, now) }}</span>
      <template v-if="changes.length === 1">
        <strong class="min-w-16 truncate">{{ changes[0].name }}:</strong>
        <span class="min-w-0 shrink-0 max-sm:shrink max-sm:truncate">{{ changes[0].text }}</span>
      </template>
      <!-- What has changed is on each product: here there is only room to say which ones. -->
      <template v-else>
        <strong class="shrink-0">{{ changes.length }} prodotti<span class="max-sm:sr-only"> cambiati</span>:</strong>
        <span class="min-w-0 truncate">{{ changes.map(({ name }) => name).join(', ') }}</span>
      </template>
    </template>
  </p>
</template>
