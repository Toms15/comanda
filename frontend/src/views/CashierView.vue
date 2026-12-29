<script setup lang="ts">
import AreaLayout from '../components/AreaLayout.vue'
import OpenEvening from '../components/OpenEvening.vue'
import OrderEntry from '../components/OrderEntry.vue'
import StorageProblem from '../components/StorageProblem.vue'
import SyncStatusBar from '../components/SyncStatusBar.vue'
import { useLocalStore } from '../injection'
import { useLive } from '../live'

const evening = useLive(useLocalStore().evening)
</script>

<template>
  <AreaLayout title="Cassa" fill>
    <template #status><SyncStatusBar class="lg:order-2 lg:shrink-0 lg:border-0 lg:p-0" /></template>
    <OrderEntry v-if="evening" :evening="evening" />
    <OpenEvening v-else-if="evening === null" />
    <StorageProblem v-else />
  </AreaLayout>
</template>
