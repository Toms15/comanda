<script setup lang="ts">
import { CircleAlert } from '@lucide/vue'
import { useRoute } from 'vue-router'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import UpdateProposal from '../components/UpdateProposal.vue'

// A role's own area is where «Torna all'app» leads: from there it would open this page again.
const isHome = useRoute().meta.role !== undefined

const reload = () => location.reload()
</script>

<template>
  <!-- In an area, which should have had it in its header. -->
  <UpdateProposal v-if="isHome" />
  <main class="mx-auto flex w-full max-w-3xl flex-col gap-4 p-6">
    <Alert variant="destructive">
      <CircleAlert aria-hidden="true" />
      <AlertDescription>
        <p class="font-bold">Questa pagina non si è aperta.</p>
        <p>Collegati a internet e tocca «Ricarica».<template v-if="!isHome"> Il resto dell'app continua a funzionare.</template></p>
      </AlertDescription>
    </Alert>
    <div class="flex flex-wrap gap-3">
      <Button type="button" @click="reload">Ricarica</Button>
      <Button v-if="!isHome" as-child variant="outline">
        <RouterLink to="/">Torna all'app</RouterLink>
      </Button>
    </div>
  </main>
</template>
