<script setup lang="ts">
import { computed } from 'vue'
import { BellRing, Volume2, VolumeX } from '@lucide/vue'
import { useSound } from '../injection'

/** One tap starts the service, or brings the sound back. Once it is on, it opens the explanations. */
const emit = defineEmits<{ explain: [] }>()
const sound = useSound()

const LOOK = {
  off: { icon: BellRing, title: 'Inizia servizio', text: 'Suono spento', class: 'border-foreground bg-note' },
  starting: { icon: Volume2, title: 'Un attimo…', text: 'Provo il suono', class: 'border-input bg-background' },
  on: { icon: Volume2, title: 'In servizio', text: 'Suono attivo', class: 'border-input bg-background' },
  stopped: { icon: VolumeX, title: 'Suono fermo', text: 'Tocca: riattiva', class: 'border-destructive bg-destructive text-white' },
} as const
const look = computed(() => LOOK[sound.state.value])

async function press() {
  const before = sound.state.value
  if (before === 'starting') return
  if (before === 'on') return emit('explain')
  await sound.start()
  if (sound.state.value === 'stopped') emit('explain')
}
</script>

<template>
  <!-- As large whatever it says. -->
  <button
    type="button"
    :class="['flex h-12 w-43 shrink-0 touch-manipulation items-center gap-2 rounded-lg border-2 px-2 text-left text-base leading-5 whitespace-nowrap outline-none focus-visible:ring-3 focus-visible:ring-ring focus-visible:ring-offset-2', look.class]"
    @click="press"
  >
    <component :is="look.icon" aria-hidden="true" class="size-6 shrink-0" />
    <span class="min-w-0"><strong class="block">{{ look.title }}</strong> {{ look.text }}</span>
  </button>
</template>
