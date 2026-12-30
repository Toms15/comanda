<script setup lang="ts" generic="T extends string | boolean">
import { Circle, CircleCheckBig } from '@lucide/vue'
import { Button } from '@/components/ui/button'

/** Two answers side by side, always in the same place. The one chosen has a mark, and not only another colour. */
defineProps<{ labelledby: string; options: readonly { value: T; label: string }[] }>()
const chosen = defineModel<T | null>({ required: true })
</script>

<template>
  <div role="group" :aria-labelledby="labelledby" class="grid grid-cols-2 gap-2">
    <Button
      v-for="{ value, label } in options"
      :key="String(value)"
      type="button"
      :variant="chosen === value ? 'default' : 'outline'"
      class="min-h-16 min-w-0 touch-manipulation justify-start border-2 px-3 text-left leading-tight whitespace-normal has-[>svg]:px-3 max-sm:px-2 max-sm:text-base max-sm:has-[>svg]:px-2"
      :aria-pressed="chosen === value"
      @click="chosen = value"
    >
      <component :is="chosen === value ? CircleCheckBig : Circle" aria-hidden="true" class="size-6" />{{ label }}
    </Button>
  </div>
</template>
