<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { CircleQuestionMark, QrCode, TriangleAlert, UserCheck } from '@lucide/vue'
import { useOffers, useSync } from '../injection'
import { operatorText } from '../sync-text'

/** `serving`: with no evening open nobody expects the operator to be there. `away`: nor does a device that is not at work show anything. */
const props = defineProps<{ serving: boolean; away: boolean }>()
const { toShow, show } = useOffers()
/** The orders to be passed on with a QR: as long as there are any, they are what there is to say of the operator. */
const left = computed(() => (props.away ? 0 : toShow.value.length))
const { status, operator } = useSync()

const shown = computed(() => operatorText(status.value, operator.value, Date.now()))
const warn = computed(() => shown.value.warn && props.serving)
const icon = computed(() => (warn.value ? TriangleAlert : shown.value.text === 'collegato' ? UserCheck : CircleQuestionMark))

// Read aloud when it changes, and not at every second that goes by.
const announcement = ref('')
watch(warn, (now) => (announcement.value = now ? "L'operatore non è collegato." : ''))
const offer = ref('')
watch(left, (now) => (offer.value = now === 0 ? '' : now === 1 ? "1 ordine non è arrivato all'operatore: mostra il QR." : `${now} ordini non sono arrivati all'operatore: mostra i QR.`), { immediate: true })
</script>

<template>
  <!-- As large whatever it says. -->
  <div :class="['relative flex h-12 w-45 shrink-0 items-center gap-2 rounded-lg border-2 px-2.5 max-sm:w-40 max-sm:gap-1.5 max-sm:px-2 lg:max-xl:w-43', left ? 'border-foreground bg-foreground text-background' : warn ? 'border-foreground bg-note' : 'border-transparent bg-background']">
    <template v-if="left">
      <QrCode aria-hidden="true" class="size-6 shrink-0 max-sm:size-5" />
      <!-- The whole box is the button. -->
      <button
        type="button"
        class="min-w-0 touch-manipulation text-left text-base leading-5 whitespace-nowrap outline-none after:absolute after:-inset-0.5 after:rounded-lg focus-visible:after:ring-3 focus-visible:after:ring-ring focus-visible:after:ring-offset-2"
        @click="show(toShow[0]!.id)"
      >
        <strong class="block underline underline-offset-2">Mostra QR</strong>
        <span class="tabular-nums">{{ left === 1 ? '1 ordine' : `${left} ordini` }}</span>
      </button>
    </template>
    <component v-if="!left" :is="icon" aria-hidden="true" class="size-6 shrink-0 max-sm:size-5" />
    <p v-if="!left" class="min-w-0 text-base leading-5 whitespace-nowrap">
      Operatore
      <strong class="block truncate tabular-nums">{{ shown.text }}</strong>
    </p>
    <p role="status" class="sr-only">{{ announcement }}</p>
    <p role="status" class="sr-only">{{ offer }}</p>
  </div>
</template>
