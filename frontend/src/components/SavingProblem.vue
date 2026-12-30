<script setup lang="ts">
/** Beside `useSaving`. */
defineProps<{ slow: boolean; failed: boolean }>()
</script>

<template>
  <p v-if="slow" role="alert" class="font-semibold">Sto ancora salvando: aspetta. Se non cambia nulla, chiudi l'app e riaprila, senza mai eliminarla.</p>
  <p v-else-if="failed" role="alert" class="font-semibold text-destructive">Non salvato: riprova. Se succede ancora, chiudi l'app e riaprila, senza mai eliminarla.</p>
</template>
