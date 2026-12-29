<script setup lang="ts">
import { computed, onScopeDispose, shallowRef, useTemplateRef, watch } from 'vue'
import { TriangleAlert } from '@lucide/vue'
import { Button } from '@/components/ui/button'
import type { CartChange } from '../cart'
import { useHiddenRows } from '../hidden-rows'
import { formatPrice } from '../money'
import HiddenRows from './HiddenRows.vue'

/** Less than this and nobody has read it: a tap that comes sooner was meant for something else. */
const READ_MS = 700

const props = defineProps<{ changes: CartChange[] }>()
const emit = defineEmits<{ seen: [changes: CartChange[]] }>()

/** Those that have been on the screen long enough. Only these can be acknowledged, whatever arrives in the meantime. */
const read = shallowRef<CartChange[]>([])
const allRead = computed(() => props.changes.every((change) => read.value.includes(change)))
let timer: ReturnType<typeof setTimeout> | undefined
/** From the start at every tap too: whoever is still tapping was using what is now behind the notice. */
function startReading() {
  clearTimeout(timer)
  if (!allRead.value) timer = setTimeout(() => (read.value = props.changes), READ_MS)
}
watch(() => props.changes, startReading, { immediate: true })
onScopeDispose(() => clearTimeout(timer))

const list = useTemplateRef<HTMLElement>('list')
const hidden = useHiddenRows(list, () => props.changes)
</script>

<template>
  <!-- The button is on the left: + and − are always on the right, so it never comes up under a finger that is using them. -->
  <div role="alert" class="flex flex-col gap-2 rounded-xl border-2 border-foreground bg-note p-3 shadow-lg" @pointerdown="startReading">
    <p class="flex items-center gap-2 text-xl leading-tight font-bold">
      <TriangleAlert aria-hidden="true" class="size-7 shrink-0" />
      {{ changes.length === 1 ? '1 modifica' : `${changes.length} modifiche` }} al listino
    </p>
    <ul ref="list" class="relative max-h-40 overflow-y-auto leading-tight font-semibold wrap-anywhere">
      <li v-for="(change, index) in changes" :key="index" class="py-1">
        <template v-if="change.kind === 'price'">
          {{ change.name }}: ora {{ formatPrice(change.to) }}&nbsp;€, prima {{ formatPrice(change.from) }}&nbsp;€.
        </template>
        <template v-else-if="change.kind === 'name'">{{ change.from }} ora si chiama {{ change.to }}.</template>
        <template v-else>{{ change.name }}: tolto, non è più in vendita.</template>
      </li>
    </ul>
    <div class="flex items-center gap-4">
      <Button type="button" class="w-36 touch-manipulation" :disabled="!allRead" @click="emit('seen', read)">Ho visto</Button>
      <HiddenRows v-bind="hidden" class="grow flex-wrap" />
    </div>
  </div>
</template>
