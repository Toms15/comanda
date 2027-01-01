<script setup lang="ts">
import { ref } from 'vue'
import AreaLayout from '../components/AreaLayout.vue'
import OrderBoard from '../components/OrderBoard.vue'
import ServiceButton from '../components/ServiceButton.vue'
import ServiceDialog from '../components/ServiceDialog.vue'
import SyncStatusBar from '../components/SyncStatusBar.vue'

const explaining = ref(false)
</script>

<template>
  <AreaLayout title="Operatore" fill>
    <template #status><SyncStatusBar class="lg:order-2 lg:shrink-0 lg:border-0 lg:p-0">
      <!-- On a large screen the header is full: it is beside the orders. At the end of the row, or it would move with the status. -->
      <ServiceButton class="md:ml-auto lg:hidden" @explain="explaining = true" />
    </SyncStatusBar></template>
    <OrderBoard :covered="explaining" @explain="explaining = true" />
    <ServiceDialog v-model:open="explaining" />
  </AreaLayout>
</template>
