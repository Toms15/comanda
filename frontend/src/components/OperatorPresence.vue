<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { CircleQuestionMark, QrCode, TriangleAlert, UserCheck } from '@lucide/vue'
import { useOffers, useSync } from '../injection'
import { operatorText } from '../sync-text'

/** `serving`: with no evening open nobody expects the operator to be there. `away`: nor does a device that is not at work show anything. */
const props = defineProps<{ serving: boolean; away: boolean }>()
const { waiting, toShow, show } = useOffers()
/** What is to be passed on with a QR: as long as there are any, they are what there is to say of the operator. */
const left = computed(() => (props.away ? 0 : toShow.value.length))
/** Once all the QRs have been shown: whether they were read is not known here, and until it is they are not forgotten. */
const unconfirmed = computed(() => (props.away || left.value ? 0 : waiting.value.length))
const { status, operator } = useSync()

const shown = computed(() => operatorText(status.value, operator.value, Date.now()))
const warn = computed(() => shown.value.warn && props.serving)
const icon = computed(() => (warn.value ? TriangleAlert : shown.value.text === 'collegato' ? UserCheck : CircleQuestionMark))

// Read aloud when it changes, and not at every second that goes by.
const announcement = ref('')
watch(warn, (now) => (announcement.value = now ? "L'operatore non è collegato." : ''))
const offer = ref('')
const cancels = computed(() => (props.away ? 0 : toShow.value.filter(({ cancellation }) => cancellation).length))
const what = computed(() => {
  const [all, cancelled] = [left.value, cancels.value]
  if (cancelled === 0) return all === 1 ? '1 ordine' : `${all} ordini`
  if (cancelled === all) return all === 1 ? '1 annullato' : `${all} annullati`
  return `${all} da mostrare`
})
watch(
  () => [left.value, cancels.value] as const,
  ([all, cancelled]) => {
    const orders = all - cancelled
    offer.value = [
      cancelled > 0 && (cancelled === 1 ? "1 annullamento può non essere arrivato all'operatore: mostra il QR." : `${cancelled} annullamenti possono non essere arrivati all'operatore: mostra i QR.`),
      orders > 0 && (orders === 1 ? "1 ordine non è arrivato all'operatore: mostra il QR." : `${orders} ordini non sono arrivati all'operatore: mostra i QR.`),
    ].filter(Boolean).join(' ')
  },
  { immediate: true },
)
</script>

<template>
  <!-- As large whatever it says: the third line takes the room it always has, as tall as the text beside it. -->
  <div class="flex h-15 shrink-0 items-center md:-my-1.5">
    <div :class="['relative flex w-45 shrink-0 items-center gap-2 rounded-lg border-2 px-2.5 max-sm:w-40 max-sm:gap-1.5 max-sm:px-2 lg:max-xl:w-43', unconfirmed ? 'h-15' : 'h-12', left ? 'border-foreground bg-foreground text-background' : warn ? 'border-foreground bg-note' : 'border-transparent bg-background']">
      <template v-if="left">
        <QrCode aria-hidden="true" class="size-6 shrink-0 max-sm:size-5" />
        <!-- The whole box is the button. -->
        <button
          type="button"
          class="min-w-0 touch-manipulation text-left text-base leading-5 whitespace-nowrap outline-none after:absolute after:-inset-0.5 after:rounded-lg focus-visible:after:ring-3 focus-visible:after:ring-ring focus-visible:after:ring-offset-2"
          @click="show(toShow[0]!.id)"
        >
          <strong class="block underline underline-offset-2">Mostra QR</strong>
          <span class="tabular-nums">{{ what }}</span>
        </button>
      </template>
      <component v-if="!left" :is="icon" aria-hidden="true" class="size-6 shrink-0 max-sm:size-5" />
      <div v-if="!left" :class="['min-w-0 text-base whitespace-nowrap', unconfirmed ? 'pb-4.5 leading-4.5' : 'leading-5']">
        <p>Operatore <strong class="block truncate tabular-nums">{{ shown.text }}</strong></p>
        <!-- Under the icon too, or it would not fit. The whole box is the button. -->
        <button
          v-if="unconfirmed"
          type="button"
          class="absolute bottom-0.5 left-2 touch-manipulation text-sm leading-4.5 underline outline-none after:absolute after:-inset-x-2.5 after:-top-10 after:-bottom-0.5 after:rounded-lg focus-visible:after:ring-3 focus-visible:after:ring-ring"
          @click="show(waiting[0]!.id)"
        >
          {{ unconfirmed }} senza conferma<span class="sr-only"> dell'operatore: mostra i QR</span>
        </button>
      </div>
      <p role="status" class="sr-only">{{ announcement }}</p>
      <p role="status" class="sr-only">{{ offer }}</p>
    </div>
  </div>
</template>
