<script setup lang="ts">
import { computed, useTemplateRef } from 'vue'
import { Camera, CircleCheck, CircleX } from '@lucide/vue'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { CAMERA_TEXT, useQrCamera } from '../qr-camera'
import { recognizeTrialOrder, TRIAL_SIZES } from '../trial-order'
import CameraProblem from './CameraProblem.vue'

const video = useTemplateRef('video')
const { state, reading, problem, start, stop } = useQrCamera(video)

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

    <CameraProblem v-if="problem" :problem="problem" />

    <!-- Always in the page, even when empty: VoiceOver announces only what changes inside it. -->
    <div role="status">
      <p v-if="state !== 'off'">{{ CAMERA_TEXT[state] }}</p>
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
