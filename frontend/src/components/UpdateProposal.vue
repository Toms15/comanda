<script setup lang="ts">
import { RefreshCw } from '@lucide/vue'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { watchForUpdates } from '../update'

const { available, apply, postpone } = watchForUpdates()
</script>

<template>
  <!-- In the page flow, so it never covers a button. -->
  <div v-if="available" class="px-6 py-3">
    <Alert role="status">
      <RefreshCw aria-hidden="true" />
      <AlertDescription class="flex flex-wrap items-center gap-x-6 gap-y-3 text-foreground">
        <p class="flex-1 basis-60">
          È disponibile una nuova versione. L'app si ricarica: prima finisci quello che stai facendo.
        </p>
        <div class="flex flex-wrap gap-3">
          <Button type="button" variant="outline" @click="postpone">Più tardi</Button>
          <Button type="button" @click="apply">Aggiorna ora</Button>
        </div>
      </AlertDescription>
    </Alert>
  </div>
</template>
