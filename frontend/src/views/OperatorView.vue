<script setup lang="ts">
import AreaLayout from '../components/AreaLayout.vue'
import OrderBoard from '../components/OrderBoard.vue'
import SyncStatusBar from '../components/SyncStatusBar.vue'
</script>

<template>
  <AreaLayout title="Operatore" fill>
    <template #status><SyncStatusBar class="lg:order-2 lg:shrink-0 lg:border-0 lg:p-0" /></template>
    <OrderBoard />
  </AreaLayout>
</template>
