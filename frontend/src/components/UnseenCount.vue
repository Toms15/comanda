<script setup lang="ts">
/** In a button, which stays as tall: how many new orders have arrived out of sight. */
defineProps<{ count: number }>()
</script>

<template>
  <span v-if="count > 0" class="-my-1 rounded-full border-2 border-current px-1.5 text-base leading-5 font-bold tabular-nums">
    <span aria-hidden="true">+{{ count }}</span><span class="sr-only">{{ count }} {{ count === 1 ? 'arrivato' : 'arrivati' }}</span>
  </span>
</template>
