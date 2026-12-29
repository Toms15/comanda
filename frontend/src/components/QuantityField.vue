<script setup lang="ts">
import { ref } from 'vue'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { MAX_QUANTITY } from '../operations'

/** A quantity that has no button of its own. `label` is read aloud, `action` is on the button. */
defineProps<{ label: string; action: string; disabled?: boolean }>()
/** Null when what is typed is not a quantity. */
const emit = defineEmits<{ save: [event: Event, quantity: number | null] }>()

const typed = ref('')
const wrong = ref(false)

function save(event: Event) {
  const quantity = /^\d+$/.test(typed.value.trim()) ? Number(typed.value) : 0
  wrong.value = quantity < 1 || quantity > MAX_QUANTITY
  emit('save', event, wrong.value ? null : quantity)
}
const clear = () => {
  typed.value = ''
  wrong.value = false
}
defineExpose({ clear })
</script>

<template>
  <form novalidate class="flex min-w-0 gap-2" @submit.prevent="save">
    <Input
      v-model="typed"
      inputmode="numeric"
      autocomplete="off"
      maxlength="4"
      placeholder="Altro"
      class="h-14 w-20 px-2 text-center text-xl tabular-nums"
      :aria-label="label"
      :aria-invalid="wrong"
      @update:model-value="wrong = false"
    />
    <Button type="submit" variant="outline" class="min-h-14 touch-manipulation border-2 px-3" :aria-disabled="disabled || undefined">{{ action }}</Button>
  </form>
</template>
