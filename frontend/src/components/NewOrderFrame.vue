<script setup lang="ts">
/** Around the whole screen, windows included: seen from afar, it covers nothing and lets every tap through. `turn`: it beats again. */
defineProps<{ turn: number }>()
</script>

<template>
  <!-- With reduced motion it stays still, and as visible. -->
  <div :key="turn" aria-hidden="true" data-new-order-frame class="new-order-frame pointer-events-none fixed inset-0 z-60 border-5 border-foreground" />
</template>

<style scoped>
.new-order-frame {
  box-shadow: inset 0 0 0 3px var(--note);
  animation: beat 1s ease-in-out 5;
}
/* Once a second: far from what can trigger a seizure. */
@keyframes beat {
  50% {
    opacity: 0.15;
  }
}
</style>
