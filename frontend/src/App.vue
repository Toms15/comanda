<script setup lang="ts">
import { provide, ref, watch } from 'vue'
import InstallGuide from './components/InstallGuide.vue'
import UpdateProposal from './components/UpdateProposal.vue'
import { updateKey, useSync } from './injection'
import { shouldGuideInstall, skipInstallGuide } from './install'
import { watchForUpdates } from './update'

const guideInstall = ref(shouldGuideInstall())

const update = watchForUpdates()
provide(updateKey, update)
// The server may be sending news that only a newer version understands. Once, not at every attempt.
const sync = useSync()
watch(sync.status, (status) => {
  if (status === 'invalid') update.look()
})

function skipGuide() {
  guideInstall.value = false
  skipInstallGuide()
}
</script>

<template>
  <div class="safe-area flex min-h-dvh flex-col text-lg">
    <!-- The areas have a place for it in their header. -->
    <UpdateProposal v-if="guideInstall || !$route.meta.role" />
    <InstallGuide v-if="guideInstall" @skip="skipGuide" />
    <RouterView v-else />
  </div>
</template>
