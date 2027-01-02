<script setup lang="ts">
import { computed } from 'vue'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useLocalStore, useSession, useSync } from '../injection'
import { mustStay, type Leaving } from '../leaving'
import { useLive } from '../live'
import { canWork } from '../seat'
import { useSettling } from '../settling'
import { useSignIn } from '../sign-in'
import { SYNC_TEXT } from '../sync-text'

/** Why the user is still here. Once everything has been sent it says so, and they can go. */
const props = defineProps<{ leaving: Extract<Leaving, { state: 'unsent' | 'unknown' }>; busy: boolean }>()
const emit = defineEmits<{ close: []; leave: [] }>()
const session = useSession()
const sync = useSync()
const store = useLocalStore()
const { checking, problem, signIn } = useSignIn()

const seat = useLive(store.seat)
const live = useLive(store.unsent)
const unsent = computed(() => (props.leaving.state === 'unknown' ? null : (live.value ?? props.leaving.unsent)))
const stuck = computed(() => !unsent.value || mustStay(unsent.value))
const title = computed(() => (stuck.value ? 'Non puoi ancora uscire' : 'Uscire?'))
const what = computed(() => {
  const queued = unsent.value?.queued ?? 0
  if (queued === 1) return "C'è 1 operazione non ancora inviata."
  return queued > 0 ? `Ci sono ${queued} operazioni non ancora inviate.` : 'Ci sono dati da ricontrollare con il server.'
})
const advice = computed(() => {
  const status = sync.status.value
  if (status === 'online' || status === 'waiting') return 'Di solito bastano pochi secondi: aspetta.'
  if (status === 'signed-out') return "L'accesso è scaduto: accedi di nuovo, e partiranno da sole."
  return SYNC_TEXT[status].advice
})
// The button to leave comes under a finger that may be tapping on something else.
const settling = useSettling(() => true, () => stuck.value)
</script>

<template>
  <Dialog open @update:open="emit('close')">
    <DialogContent :aria-describedby="undefined" @interact-outside.prevent>
      <DialogHeader>
        <DialogTitle class="pr-12">{{ title }}</DialogTitle>
      </DialogHeader>
      <p v-if="!unsent">I dati di questo dispositivo non si aprono, e non si sa se c'è ancora qualcosa da inviare. Chiudi l'app e riaprila, senza mai eliminarla.</p>
      <template v-else-if="stuck">
        <p role="status"><strong>{{ what }}</strong> Può inviare da qui solo «{{ session.user.value?.username }}».</p>
        <p>{{ advice }}</p>
        <p v-if="canWork(seat)">Intanto puoi continuare a lavorare.</p>
        <p v-if="problem" role="alert" class="font-semibold text-destructive">{{ problem }}</p>
      </template>
      <p v-else-if="unsent.refused > 0">
        <strong>{{ unsent.refused === 1 ? "C'è 1 operazione rifiutata dal server." : `Ci sono ${unsent.refused} operazioni rifiutate dal server.` }}</strong>
        {{ unsent.refused === 1 ? 'Resta salvata' : 'Restano salvate' }} su questo dispositivo anche se esci: non eliminare l'app, e avvisa chi la gestisce.
      </p>
      <p v-else role="status">È tutto inviato: ora puoi uscire.</p>
      <DialogFooter :inert="settling || busy">
        <Button type="button" variant="outline" size="lg" class="touch-manipulation" @click="emit('close')">{{ stuck ? 'Chiudi' : 'Resta' }}</Button>
        <Button v-if="!stuck" type="button" size="lg" class="touch-manipulation" @click="emit('leave')">{{ unsent?.refused ? 'Esci lo stesso' : 'Esci' }}</Button>
        <Button v-else-if="unsent && sync.status.value === 'signed-out'" type="button" size="lg" class="touch-manipulation" :disabled="checking" @click="signIn">
          Accedi di nuovo
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
