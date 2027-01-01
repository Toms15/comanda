<script setup lang="ts">
import { computed } from 'vue'
import { CircleCheck, Lightbulb, TriangleAlert, Volume2 } from '@lucide/vue'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useScreenLock, useSound } from '../injection'
import AutoLockSteps from './AutoLockSteps.vue'

/** Whether new orders can be heard and the screen stays on, and what to do if not. */
const open = defineModel<boolean>('open', { required: true })
const sound = useSound()
const screenLock = useScreenLock()

const working = computed(() => sound.state.value === 'on')
const trying = computed(() => sound.state.value === 'starting')
const lit = computed(() => screenLock.state.value === 'on')

function end() {
  sound.stop()
  open.value = false
}
/** Always afresh, as a tap allows: it may be silent even if everything says that it works. The trial is heard all the same. */
const tryOut = () => void sound.start()
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent :aria-describedby="undefined" class="max-h-[calc(100dvh-2rem)] overflow-y-auto">
      <DialogHeader>
        <DialogTitle class="pr-12">Servizio</DialogTitle>
      </DialogHeader>
      <section aria-labelledby="sound-title" class="flex flex-col gap-2">
        <h3 id="sound-title" class="flex items-center gap-2 text-xl font-bold">
          <component :is="trying ? Volume2 : working ? CircleCheck : TriangleAlert" aria-hidden="true" class="size-6 shrink-0" />
          {{ trying ? 'Provo il suono…' : working ? 'Il suono è attivo' : 'Il suono è fermo' }}
        </h3>
        <p v-if="!working && !trying">I nuovi ordini arrivano e si vedono, ma non suonano.</p>
        <p>Non lo senti? Alza il volume con i tasti del dispositivo, togli la modalità silenziosa e scollega gli auricolari.</p>
        <Button type="button" variant="outline" class="touch-manipulation" :disabled="trying" @click="tryOut">
          {{ working || trying ? 'Prova il suono' : 'Riattiva il suono' }}
        </Button>
      </section>
      <section aria-labelledby="screen-title" class="flex flex-col gap-2 border-t pt-3">
        <h3 id="screen-title" class="flex items-center gap-2 text-xl font-bold">
          <component :is="lit ? Lightbulb : TriangleAlert" aria-hidden="true" class="size-6 shrink-0" />
          {{ lit ? 'Lo schermo dovrebbe restare acceso' : 'Lo schermo può spegnersi' }}
        </h3>
        <p>{{ lit ? 'Se si spegne lo stesso:' : 'Per non farlo spegnere:' }}</p>
        <AutoLockSteps />
      </section>
      <DialogFooter>
        <Button type="button" variant="outline" @click="end">Termina servizio</Button>
        <Button type="button" @click="open = false">Chiudi</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
