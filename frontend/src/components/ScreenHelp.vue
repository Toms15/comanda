<script setup lang="ts">
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { rememberAutoLockOff } from '../auto-lock'
import AutoLockSteps from './AutoLockSteps.vue'

/** What to do if the app cannot keep the screen on. */
const open = defineModel<boolean>('open', { required: true })

function done() {
  open.value = false
  rememberAutoLockOff()
}
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent :aria-describedby="undefined">
      <DialogHeader>
        <DialogTitle class="pr-12">Lo schermo può spegnersi</DialogTitle>
      </DialogHeader>
      <p>L'app prova a tenerlo acceso, ma non tutti i dispositivi lo permettono. Per non farlo spegnere:</p>
      <AutoLockSteps />
      <DialogFooter>
        <Button type="button" variant="outline" @click="open = false">Chiudi</Button>
        <Button type="button" @click="done">Ho fatto</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
