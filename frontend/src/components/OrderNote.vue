<script setup lang="ts">
import { MessageSquareWarning } from '@lucide/vue'

defineProps<{ note: string }>()
</script>

<template>
  <!-- A border, an icon and a word: never the colour alone. -->
  <div class="flex gap-3 rounded-lg border-4 border-foreground bg-note p-3 text-foreground">
    <MessageSquareWarning aria-hidden="true" class="size-8 shrink-0" />
    <p class="min-w-0 text-2xl leading-tight font-bold wrap-anywhere">
      <span class="block text-lg tracking-wide uppercase">Nota<span class="sr-only">:</span></span>
      {{ note }}
    </p>
  </div>
</template>
