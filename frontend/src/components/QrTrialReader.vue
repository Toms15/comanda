<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, useTemplateRef } from 'vue'
import { Camera, CircleAlert, CircleCheck, CircleX } from '@lucide/vue'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { openRearCamera } from '../camera'
import { explainScanProblem } from '../camera-problem'
import { loadQrReader } from '../qr-reader'
import { createQrScanner } from '../qr-scanner'
import { recognizeTrialOrder, TRIAL_SIZES } from '../trial-order'

const video = useTemplateRef('video')
const { state, reading, failure, start, stop, pause, resume } = createQrScanner({
  openCamera: openRearCamera,
  loadReader: () => loadQrReader(() => video.value),
  show(stream) {
    if (!video.value) return
    video.value.srcObject = stream
    // Refused only when the camera goes off in the meantime.
    if (stream) video.value.play().catch(() => {})
  },
})

const INSTRUCTIONS = {
  off: '',
  starting: 'Avvio della fotocamera…',
  scanning: 'Inquadra il QR: deve entrare tutto e restare fermo.',
  suspended:
    "Il dispositivo ha sospeso la fotocamera, per esempio per una chiamata o un'altra app. Riparte da sola appena torna libera; se non succede, fermala e riavviala.",
}

const problem = computed(() => (failure.value ? explainScanProblem(failure.value) : null))
const result = computed(() => {
  if (!reading.value) return null
  const { text, milliseconds } = reading.value
  const products = recognizeTrialOrder(text)
  return {
    text,
    products,
    step: TRIAL_SIZES.findIndex((size) => size === products) + 1,
    bytes: new TextEncoder().encode(text).length.toLocaleString('it'),
    seconds: (milliseconds / 1000).toLocaleString('it', { minimumFractionDigits: 1, maximumFractionDigits: 1 }),
  }
})

const followVisibility = () => (document.visibilityState === 'hidden' ? pause() : resume())
onMounted(() => document.addEventListener('visibilitychange', followVisibility))
onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', followVisibility)
  stop()
})
</script>

<template>
  <div class="mx-auto flex w-full max-w-3xl flex-col gap-4">
    <p v-if="state === 'off' && !result && !problem">
      Apri questa pagina su un secondo schermo, scegli «Mostra» e inquadra il QR. Funziona anche in modalità aereo.
    </p>

    <!-- Always in the page: the camera needs it before it is visible. -->
    <div v-show="state !== 'off'" class="overflow-hidden rounded-lg border bg-muted">
      <video
        ref="video"
        class="max-h-[60dvh] min-h-48 w-full object-contain"
        aria-label="Immagine della fotocamera"
        autoplay
        muted
        playsinline
      />
    </div>

    <Alert v-if="problem" variant="destructive">
      <CircleAlert aria-hidden="true" />
      <AlertDescription>
        <p class="font-bold">{{ problem.title }}</p>
        <ol class="mt-2 flex list-decimal flex-col gap-2 pl-6 text-foreground">
          <li v-for="step in problem.steps" :key="step">{{ step }}</li>
        </ol>
      </AlertDescription>
    </Alert>

    <!-- Always in the page, even when empty: VoiceOver announces only what changes inside it. -->
    <div role="status">
      <p v-if="state !== 'off'">{{ INSTRUCTIONS[state] }}</p>
      <Alert v-else-if="result" role="group">
        <CircleCheck v-if="result.products" aria-hidden="true" />
        <CircleX v-else aria-hidden="true" />
        <AlertDescription class="text-foreground">
          <p class="font-bold">
            {{
              result.products
                ? `Misura ${result.step} letta: contenuto identico`
                : 'QR letto, ma non è uno di quelli di prova'
            }}
          </p>
          <p>{{ result.bytes }} byte in {{ result.seconds }} secondi.</p>
        </AlertDescription>
      </Alert>
    </div>

    <section v-if="result" aria-labelledby="qr-content">
      <h2 id="qr-content" class="mb-2 font-semibold">Contenuto</h2>
      <p class="rounded-lg border p-4 font-mono text-base break-all whitespace-pre-wrap">{{ result.text }}</p>
    </section>

    <Button v-if="state === 'off'" type="button" size="lg" class="order-first" @click="start">
      <Camera aria-hidden="true" />
      {{ problem ? 'Riprova' : result ? 'Leggi un altro QR' : 'Avvia fotocamera' }}
    </Button>
    <Button v-else type="button" size="lg" variant="outline" class="order-first" @click="stop">Ferma fotocamera</Button>
  </div>
</template>
