<script setup lang="ts">
import { ref } from 'vue'
import InstallGuide from './components/InstallGuide.vue'
import UpdateProposal from './components/UpdateProposal.vue'
import { shouldGuideInstall, skipInstallGuide } from './install'

const guideInstall = ref(shouldGuideInstall())

function skipGuide() {
  guideInstall.value = false
  skipInstallGuide()
}
</script>

<template>
  <div class="safe-area flex min-h-dvh flex-col text-lg">
    <UpdateProposal />
    <InstallGuide v-if="guideInstall" @skip="skipGuide" />
    <RouterView v-else />
  </div>
</template>
