<script setup lang="ts">
import { computed, ref } from 'vue'
import { ChevronLeft } from '@lucide/vue'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useSettling } from '../settling'
import QrCode from './QrCode.vue'

/**
 * A QR for the camera of the other device, as large as the screen allows, or the several ones of the same thing. `label` is what it is
 * about, `subject` changes when that does: then it starts from the first QR. `done` is what the button says at the last one.
 */
const props = defineProps<{ codes: string[]; label: string; subject: string; done: string; busy?: boolean }>()
const emit = defineEmits<{ close: []; done: [] }>()

const reached = ref({ subject: '', part: 0 })
const part = computed({
  get: () => (reached.value.subject === props.subject ? reached.value.part : 0),
  set: (part) => (reached.value = { subject: props.subject, part }),
})
const isLast = computed(() => part.value >= props.codes.length - 1)
const go = () => (isLast.value ? emit('done') : part.value++)
// The same button goes on to the next QR: a nervous finger must not skip one.
const settling = useSettling(() => true, () => `${props.subject} ${part.value}`)
</script>

<template>
  <Dialog open @update:open="emit('close')">
    <DialogContent
      :aria-describedby="undefined"
      class="flex h-[calc(100dvh-1rem)] max-h-none max-w-[calc(100%-1rem)] flex-col gap-3 p-4 max-sm:gap-2 max-sm:p-3 sm:max-w-[calc(100%-1rem)] lg:grid lg:grid-cols-[minmax(0,1fr)_19rem] lg:grid-rows-[auto_minmax(0,1fr)] lg:gap-x-5"
      @interact-outside.prevent
    >
      <DialogHeader class="pr-14 text-left lg:col-start-2">
        <DialogTitle class="wrap-anywhere"><slot name="title" /></DialogTitle>
      </DialogHeader>

      <!-- As large as the screen allows. -->
      <div class="relative min-h-0 grow lg:col-start-1 lg:row-span-2 lg:row-start-1">
        <QrCode v-if="codes[part]" :text="codes[part]!" :label="`${label}${codes.length > 1 ? `, parte ${part + 1} di ${codes.length}` : ''}`" class="absolute inset-0 size-full" />
      </div>

      <div class="flex min-h-0 shrink-0 flex-col gap-3 max-sm:gap-2 lg:overflow-y-auto">
        <slot />
        <div :inert="settling || busy" class="flex flex-col gap-3 max-sm:gap-2 lg:mt-auto">
          <p v-if="codes.length > 1" class="flex items-center justify-between gap-2 rounded-md border-2 border-foreground bg-note px-3 py-1 font-bold">
            QR {{ part + 1 }} di {{ codes.length }}: vanno letti tutti
            <Button type="button" variant="outline" size="icon" class="touch-manipulation" aria-label="QR precedente" :disabled="part === 0" @click="part--"><ChevronLeft aria-hidden="true" /></Button>
          </p>
          <Button type="button" size="lg" class="touch-manipulation" @click="go">{{ isLast ? done : `Prossimo QR (${part + 2} di ${codes.length})` }}</Button>
          <slot name="others" />
        </div>
      </div>
    </DialogContent>
  </Dialog>
</template>
