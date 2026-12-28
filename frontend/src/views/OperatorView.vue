<script setup lang="ts">
import AreaLayout from '../components/AreaLayout.vue'
import OrderList from '../components/OrderList.vue'
import SyncStatusBar from '../components/SyncStatusBar.vue'
</script>

<template>
  <AreaLayout title="Operatore">
    <template #status><SyncStatusBar /></template>
    <OrderList />
  </AreaLayout>
</template>
