<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { Button } from '@/components/ui/button'
import AreaLayout from '../components/AreaLayout.vue'
import OpenEvening from '../components/OpenEvening.vue'
import OperatorPresence from '../components/OperatorPresence.vue'
import OrderEntry from '../components/OrderEntry.vue'
import OrderList from '../components/OrderList.vue'
import StorageProblem from '../components/StorageProblem.vue'
import SyncStatusBar from '../components/SyncStatusBar.vue'
import { useLocalStore } from '../injection'
import { useLive } from '../live'

const evening = useLive(useLocalStore().evening)

const listing = ref(false)
const selling = computed(() => !listing.value)
/** Where the page of a small screen was. */
let scrolled = 0

async function show(list: boolean) {
  if (listing.value === list) return
  // Closes the keyboard, which belongs to the screen that is left. The button that was pressed keeps the focus.
  if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur()
  if (list) scrolled = window.scrollY
  listing.value = list
  await nextTick()
  window.scrollTo({ top: list ? 0 : scrolled })
}
</script>

<template>
  <AreaLayout title="Cassa" fill crowded>
    <template #title>
      <div class="flex shrink-0 items-center gap-1">
        <h1 class="sr-only">Cassa</h1>
        <!-- Two buttons and not one: a second tap changes nothing. -->
        <Button
          v-for="list in [false, true]"
          :key="String(list)"
          type="button"
          :variant="listing === list ? 'default' : 'outline'"
          class="touch-manipulation px-3 max-sm:px-2 max-sm:text-base"
          :aria-pressed="listing === list"
          @click="show(list)"
        >
          {{ list ? 'Ordini' : 'Vendita' }}
        </Button>
      </div>
    </template>
    <template #status>
      <SyncStatusBar class="lg:order-2 lg:min-w-0 lg:border-0 lg:p-0"><OperatorPresence :serving="!!evening" /></SyncStatusBar>
    </template>
    <OrderList v-if="listing" :evening-id="evening?.id" />
    <!-- Only hidden, so that whatever has been started is found as it was. -->
    <div v-show="selling" class="contents">
      <OrderEntry v-if="evening" :evening="evening" :active="selling" />
      <OpenEvening v-else-if="evening === null" />
      <StorageProblem v-else />
    </div>
  </AreaLayout>
</template>
