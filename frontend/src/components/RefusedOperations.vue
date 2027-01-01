<script setup lang="ts">
import { computed } from 'vue'
import { Button } from '@/components/ui/button'
import { useLocalStore, useSession, useSync } from '../injection'
import { ROLE_NAME } from '../claim-text'
import { useLive } from '../live'
import { describeRefused, explainRefusal } from '../refused-text'
import { useSaving } from '../saving'
import { formatSyncTime } from '../sync-text'
import SavingProblem from './SavingProblem.vue'

const store = useLocalStore()
const sync = useSync()
const session = useSession()
const items = useLive(store.refusedOperations)
/** Only those of the role now signed in can be sent again from here. */
const mine = computed(() => items.value?.filter(({ operation }) => operation.author === session.user.value?.role) ?? [])
const others = computed(() => [...new Set(items.value?.filter((item) => !mine.value.includes(item)).map(({ operation }) => `«${ROLE_NAME[operation.author]}»`))])
const { busy, slow, failed, save } = useSaving()
const queued = useLive(store.queued)
/** They leave the list as soon as they are in the queue again, and come back if the server refuses them again. */
const retried = defineModel<boolean>('retried', { required: true })

async function retry() {
  retried.value = true
  await save(store.retryRefused)
  sync.now()
}
</script>

<template>
  <div class="flex min-w-0 flex-col gap-3">
    <p v-if="items?.length">Il server non le ha accettate, ma restano salvate qui. Gli altri dispositivi non le vedono: se serve, avvisa a voce.</p>
    <p v-if="items && !mine.length && retried" role="status" class="font-semibold">{{ queued ? 'Inviate di nuovo: aspetto la risposta del server.' : 'Il server le ha accettate.' }}</p>
    <ul v-if="items?.length" aria-label="Operazioni rifiutate" class="flex flex-col gap-2">
      <li v-for="item in items" :key="item.id" class="rounded-md border-2 border-foreground bg-note px-3 py-2">
        <strong class="block leading-snug break-words">{{ describeRefused(item) }}</strong>
        <span class="block text-base leading-snug">{{ formatSyncTime(item.operation.at, Date.now()) }} · {{ explainRefusal(item.reason) }}</span>
      </li>
    </ul>
    <p v-if="mine.length" role="status" class="font-semibold">
      {{ retried && !busy ? 'Rifiutate di nuovo:' : 'Tocca «Riprova». Se tornano qui,' }} non eliminare l'app e avvisa chi la gestisce.
    </p>
    <p v-if="others.length" class="font-semibold">
      {{ mine.length ? 'Per riprovare anche le altre' : 'Per riprovare' }} deve entrare un utente {{ others.join(' o ') }}. Non eliminare l'app.
    </p>
    <SavingProblem :slow="slow" :failed="failed" />
    <Button
      v-if="mine.length"
      type="button"
      size="lg"
      class="touch-manipulation"
      :disabled="busy || sync.status.value !== 'online'"
      @click="retry"
    >
      {{ sync.status.value === 'online' ? 'Riprova' : 'Riprova quando torni online' }}
    </Button>
  </div>
</template>
