<script setup lang="ts">
import { useTemplateRef, watch } from 'vue'

/** Beside `useSaving`. */
const props = defineProps<{ slow: boolean; failed: boolean }>()
const text = useTemplateRef<HTMLElement>('text')
/** On a phone it would come out behind the buttons of the window, which stay at the bottom while the rest scrolls. */
watch(() => [props.slow, props.failed], () => text.value?.scrollIntoView({ block: 'center' }), { flush: 'post' })
</script>

<template>
  <p v-if="slow" ref="text" role="alert" class="font-semibold">Sto ancora salvando: aspetta. Se non cambia nulla, chiudi l'app e riaprila, senza mai eliminarla.</p>
  <p v-else-if="failed" ref="text" role="alert" class="font-semibold text-destructive">Non salvato: riprova. Se succede ancora, chiudi l'app e riaprila, senza mai eliminarla.</p>
</template>
