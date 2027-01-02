<script setup lang="ts">
import { CircleAlert } from '@lucide/vue'
import { Alert, AlertDescription } from '@/components/ui/alert'
import type { ScanProblem } from '../camera-problem'

defineProps<{ problem: ScanProblem }>()
</script>

<template>
  <Alert variant="destructive">
    <CircleAlert aria-hidden="true" />
    <AlertDescription>
      <p class="font-bold">{{ problem.title }}</p>
      <ol class="mt-2 flex list-decimal flex-col gap-2 pl-6 text-foreground">
        <li v-for="step in problem.steps" :key="step">{{ step }}</li>
      </ol>
    </AlertDescription>
  </Alert>
</template>
