<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { CircleCheck, CloudOff, RefreshCw, TriangleAlert } from '@lucide/vue'
import { Button } from '@/components/ui/button'
import { worksOffline } from '../foreground'
import { useLocalStore, useSession, useSync } from '../injection'
import { useLive } from '../live'
import { formatSyncTime, SYNC_TEXT } from '../sync-text'

const session = useSession()
const sync = useSync()
const store = useLocalStore()

const state = useLive(store.syncState)
const queued = useLive(store.queued)
const refused = useLive(store.refused)
const text = computed(() => SYNC_TEXT[sync.status.value])
const syncedAt = computed(() => {
  if (!state.value) return '…'
  return state.value.syncedAt === null ? 'mai' : formatSyncTime(state.value.syncedAt, Date.now())
})
const look = computed(() => {
  if (sync.status.value === 'online') return { icon: CircleCheck, class: 'border-success bg-success text-white' }
  if (sync.status.value === 'waiting') return { icon: RefreshCw, class: 'border-input bg-background' }
  return { icon: sync.status.value === 'offline' ? CloudOff : TriangleAlert, class: 'border-destructive bg-destructive text-white' }
})

// Read aloud only when the outcome changes: not at every sync, nor for the short wait that comes before each outcome.
const announcement = ref('')
watch(sync.status, (status) => {
  if (status !== 'waiting') announcement.value = [text.value.label, text.value.advice].filter(Boolean).join('. ')
})

const checking = ref(false)
/** Goes to the login page only if the server confirms that the session is over, so nobody is locked out while offline. */
async function signIn() {
  checking.value = true
  await session.check()
  checking.value = false
  if (worksOffline(session.user.value)) sync.start()
}
</script>

<template>
  <section aria-label="Sincronizzazione" class="border-b bg-muted px-6 py-3">
    <div class="flex flex-wrap items-center gap-x-8 gap-y-2">
      <p :class="['flex items-center gap-2 rounded-full border-2 px-4 py-1 text-2xl font-bold', look.class]">
        <component :is="look.icon" aria-hidden="true" class="size-7 shrink-0" />
        {{ text.label }}
      </p>
      <p>Ultima sincronizzazione: <strong class="tabular-nums">{{ syncedAt }}</strong></p>
      <p>Operazioni in coda: <strong class="tabular-nums">{{ queued ?? '…' }}</strong></p>
    </div>
    <div v-if="text.advice" class="mt-2 flex flex-wrap items-center gap-x-6 gap-y-2">
      <p class="flex-1 basis-60 font-medium">{{ text.advice }}</p>
      <Button v-if="sync.status.value === 'signed-out'" type="button" :disabled="checking" @click="signIn">
        Accedi di nuovo
      </Button>
    </div>
    <p v-if="refused" class="mt-2 font-bold text-destructive">
      Operazioni rifiutate dal server: {{ refused }}. Restano salvate qui: non eliminare l'app e avvisa chi la gestisce.
    </p>
    <p role="status" class="sr-only">{{ announcement }}</p>
  </section>
</template>
