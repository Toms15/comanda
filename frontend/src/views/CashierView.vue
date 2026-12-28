<script setup lang="ts">
import AreaLayout from '../components/AreaLayout.vue'
import PriceListOnSale from '../components/PriceListOnSale.vue'
import SyncStatusBar from '../components/SyncStatusBar.vue'
</script>

<template>
  <AreaLayout title="Cassa">
    <template #status><SyncStatusBar /></template>
    <PriceListOnSale />
  </AreaLayout>
</template>
