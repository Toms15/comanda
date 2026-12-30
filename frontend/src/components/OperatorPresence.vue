<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { CircleQuestionMark, TriangleAlert, UserCheck } from '@lucide/vue'
import { useSync } from '../injection'
import { operatorText } from '../sync-text'

/** `serving`: with no evening open nobody expects the operator to be there. */
const props = defineProps<{ serving: boolean }>()
const { status, operator } = useSync()

const shown = computed(() => operatorText(status.value, operator.value, Date.now()))
const warn = computed(() => shown.value.warn && props.serving)
const icon = computed(() => (warn.value ? TriangleAlert : shown.value.text === 'collegato' ? UserCheck : CircleQuestionMark))

// Read aloud when it changes, and not at every second that goes by.
const announcement = ref('')
watch(warn, (now) => (announcement.value = now ? "L'operatore non è collegato." : ''))
</script>

<template>
  <!-- As large whatever it says. -->
  <div :class="['flex h-12 w-45 shrink-0 items-center gap-2 rounded-lg border-2 px-2.5 max-sm:w-40 max-sm:gap-1.5 max-sm:px-2 lg:max-xl:w-43', warn ? 'border-foreground bg-note' : 'border-transparent bg-background']">
    <component :is="icon" aria-hidden="true" class="size-6 shrink-0 max-sm:size-5" />
    <p class="min-w-0 text-base leading-5 whitespace-nowrap">
      Operatore
      <strong class="block truncate tabular-nums">{{ shown.text }}</strong>
    </p>
    <p role="status" class="sr-only">{{ announcement }}</p>
  </div>
</template>
