<script setup lang="ts">
import { ref } from 'vue'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useUpdate } from '../injection'

const { available, applying, problem, apply, postpone } = useUpdate()
const open = ref(false)

function later() {
  open.value = false
  postpone()
}
</script>

<template>
  <!-- In the header, in place of the name of the user: whatever is below does not move under a finger. -->
  <span role="status">
    <template v-if="available">
      <span class="sr-only">È disponibile una nuova versione.</span>
      <Button type="button" variant="outline" size="sm" class="border-2 border-foreground bg-note hover:bg-note" @click="open = true">
        <span>Aggiorna<span class="max-sm:sr-only"> ora</span></span>
      </Button>
    </template>
  </span>
  <Dialog :open="open && available" @update:open="open = applying">
    <DialogContent :aria-describedby="undefined">
      <DialogHeader>
        <DialogTitle class="pr-12">Nuova versione</DialogTitle>
      </DialogHeader>
      <p>L'app si ricarica: prima finisci quello che stai facendo.</p>
      <p v-if="problem" role="alert" class="font-semibold text-destructive">{{ problem }}</p>
      <DialogFooter>
        <Button type="button" variant="outline" :disabled="applying" @click="later">Più tardi</Button>
        <Button type="button" :disabled="applying" @click="apply">{{ applying ? 'Aggiornamento…' : 'Aggiorna ora' }}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
