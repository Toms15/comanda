<script setup lang="ts">
import { TriangleAlert } from '@lucide/vue'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { useSync } from '../injection'
import { SYNC_TEXT } from '../sync-text'

// In place of data that cannot be read. While they are only being read there is nothing to say.
const { status } = useSync()
</script>

<template>
  <Alert v-if="status === 'storage'" variant="destructive" class="mb-6">
    <TriangleAlert aria-hidden="true" />
    <AlertDescription>
      <p class="text-xl font-bold">I dati di questo dispositivo non si aprono.</p>
      <p>{{ SYNC_TEXT.storage.advice }}</p>
      <p>Gli ordini già salvati sono ancora qui: eliminando l'app, o cancellando i dati del sito, si perderebbero.</p>
    </AlertDescription>
  </Alert>
</template>
