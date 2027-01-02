<script setup lang="ts">
import { ref, watch } from 'vue'
import { useSeat } from '../at-work'
import AreaLayout from '../components/AreaLayout.vue'
import OrderBoard from '../components/OrderBoard.vue'
import SeatPanel from '../components/SeatPanel.vue'
import ServiceButton from '../components/ServiceButton.vue'
import ServiceDialog from '../components/ServiceDialog.vue'
import SyncStatusBar from '../components/SyncStatusBar.vue'
import { useSound } from '../injection'
import { useSettling } from '../settling'

const explaining = ref(false)

const { seat, away, turn } = useSeat()
const sound = useSound()
/** The new orders are signalled by the device at work. */
watch(away, (now) => {
  if (!now) return
  explaining.value = false
  sound.stop()
}, { immediate: true })
/** The whole screen changes: a second tap must not press what has come under it. */
const settling = useSettling(() => turn.value > 0, () => turn.value, 700)
</script>

<template>
  <AreaLayout title="Operatore" fill>
    <template #status><SyncStatusBar class="lg:order-2 lg:shrink-0 lg:border-0 lg:p-0">
      <!-- On a large screen the header is full: it is beside the orders. At the end of the row, or it would move with the status. -->
      <ServiceButton v-if="!away" class="md:ml-auto lg:hidden" @explain="explaining = true" />
    </SyncStatusBar></template>
    <SeatPanel v-if="away" role="operator" :seat="seat ?? null" />
    <div v-else class="contents" :inert="settling"><OrderBoard @explain="explaining = true" /></div>
    <ServiceDialog v-model:open="explaining" />
  </AreaLayout>
</template>
