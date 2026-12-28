<script setup lang="ts">
import { nextTick, useTemplateRef } from 'vue'
import { ArrowDown, ArrowUp } from '@lucide/vue'
import { Button } from '@/components/ui/button'

defineProps<{ name: string; first: boolean; last: boolean; locked: boolean }>()
const emit = defineEmits<{ move: [step: -1 | 1] }>()

const buttons = useTemplateRef<HTMLElement>('buttons')

async function move(step: -1 | 1) {
  const pressed = document.activeElement
  const hadFocus = buttons.value?.contains(pressed)
  emit('move', step)
  await nextTick()
  if (!hadFocus) return
  // Moving the row can drop the focus, and at the end of the list the button turns off: the keyboard goes on from here.
  const target = pressed?.matches(':disabled') ? buttons.value?.querySelector(':enabled') : pressed
  ;(target as HTMLElement | null | undefined)?.focus()
}
</script>

<template>
  <span ref="buttons" class="inline-flex">
    <Button type="button" variant="ghost" size="icon" :aria-label="`Sposta su ${name}`" :disabled="first" :aria-disabled="locked" @click="move(-1)">
      <ArrowUp aria-hidden="true" />
    </Button>
    <Button type="button" variant="ghost" size="icon" :aria-label="`Sposta giù ${name}`" :disabled="last" :aria-disabled="locked" @click="move(1)">
      <ArrowDown aria-hidden="true" />
    </Button>
  </span>
</template>
