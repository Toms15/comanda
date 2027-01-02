<script setup lang="ts">
import { computed } from 'vue'
import { drawQr } from '../qr-drawing'

const props = defineProps<{ text: string; label: string }>()
const code = computed(() => drawQr(props.text))
</script>

<template>
  <svg :viewBox="`0 0 ${code.size} ${code.size}`" class="bg-white" shape-rendering="crispEdges" role="img" :aria-label="label">
    <path :d="code.path" fill="black" />
  </svg>
</template>
