<script setup lang="ts">
import { ref } from 'vue'
import InstallGuide from './components/InstallGuide.vue'
import UpdateProposal from './components/UpdateProposal.vue'
import { shouldGuideInstall } from './install'

const guideInstall = ref(shouldGuideInstall())
</script>

<template>
  <div class="safe-area flex min-h-dvh flex-col text-lg">
    <UpdateProposal />
    <InstallGuide v-if="guideInstall" @skip="guideInstall = false" />
    <RouterView v-else />
  </div>
</template>
