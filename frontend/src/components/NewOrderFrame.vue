<script setup lang="ts">
/** Around the whole screen, windows included: seen from afar, it lets every tap through. `turn`: it beats again. */
defineProps<{ turn: number }>()
</script>

<template>
  <!-- Thin at the top, where the status of the network begins just below: it is seen from afar at the sides. -->
  <!-- With reduced motion it stays still, and as visible. -->
  <div :key="turn" aria-hidden="true" data-new-order-frame class="new-order-frame pointer-events-none fixed inset-0 z-60 border-x-8 border-t-2 border-b-5 border-foreground">
    <div class="h-full border-x-4 border-b-3 border-note" />
  </div>
</template>

<style scoped>
.new-order-frame {
  animation: beat 1s ease-in-out 5;
}
/* Once a second: far from what can trigger a seizure. */
@keyframes beat {
  50% {
    opacity: 0.15;
  }
}
</style>
