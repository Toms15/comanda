<script setup lang="ts">
import AreaLayout from '../components/AreaLayout.vue'
import OpenEvening from '../components/OpenEvening.vue'
import OrderEntry from '../components/OrderEntry.vue'
import SyncStatusBar from '../components/SyncStatusBar.vue'
import { useLocalStore } from '../injection'
import { useLive } from '../live'

const evening = useLive(useLocalStore().evening)
</script>

<template>
  <AreaLayout title="Cassa">
    <template #status><SyncStatusBar /></template>
    <OrderEntry v-if="evening" :evening="evening" />
    <OpenEvening v-else-if="evening === null" />
  </AreaLayout>
</template>
