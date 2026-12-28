<script setup lang="ts">
import { watch } from 'vue'
import { RefreshCw } from '@lucide/vue'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { useSync } from '../injection'
import { watchForUpdates } from '../update'

const { available, applying, problem, apply, look, postpone } = watchForUpdates()

// The server may be sending news that only a newer version understands. Once, not at every attempt.
const sync = useSync()
watch(sync.status, (status) => {
  if (status === 'invalid') look()
})
</script>

<template>
  <!-- In the page flow, so it never covers a button. -->
  <div v-if="available" class="px-6 py-3">
    <Alert role="status">
      <RefreshCw aria-hidden="true" />
      <AlertDescription class="flex flex-wrap items-center gap-x-6 gap-y-3 text-foreground">
        <div class="flex-1 basis-60">
          <p>È disponibile una nuova versione. L'app si ricarica: prima finisci quello che stai facendo.</p>
          <p v-if="problem" role="alert" class="font-semibold text-destructive">{{ problem }}</p>
        </div>
        <div class="flex flex-wrap gap-3">
          <Button type="button" variant="outline" :disabled="applying" @click="postpone">Più tardi</Button>
          <Button type="button" :disabled="applying" @click="apply">
            {{ applying ? 'Aggiornamento…' : 'Aggiorna ora' }}
          </Button>
        </div>
      </AlertDescription>
    </Alert>
  </div>
</template>
