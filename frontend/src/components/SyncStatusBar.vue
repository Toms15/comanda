<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { CircleCheck, CloudOff, RefreshCw, TriangleAlert } from '@lucide/vue'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { isAutoLockOff } from '../auto-lock'
import { worksOffline } from '../foreground'
import { useLocalStore, useScreenLock, useSession, useSync } from '../injection'
import { useLasting } from '../lasting'
import { useLive } from '../live'
import { useMinute } from '../minute'
import { formatSyncTime, SYNC_TEXT } from '../sync-text'
import ScreenHelp from './ScreenHelp.vue'

const KEEP_OPEN_MS = 3000

const session = useSession()
const sync = useSync()
const store = useLocalStore()

const state = useLive(store.syncState)
const queued = useLive(store.queued)
const refused = useLive(store.refused)
/** An order is usually sent at once: then there is nothing to ask for. */
const keepOpen = useLasting(() => !!queued.value, KEEP_OPEN_MS)
const text = computed(() => SYNC_TEXT[sync.status.value])
const syncedAt = computed(() => {
  if (!state.value) return '…'
  return state.value.syncedAt === null ? 'mai' : formatSyncTime(state.value.syncedAt, Date.now())
})
const look = computed(() => {
  if (sync.status.value === 'online' && refused.value) return { icon: TriangleAlert, class: 'border-foreground bg-note' }
  if (sync.status.value === 'online') return { icon: CircleCheck, class: 'border-success bg-success text-white' }
  if (sync.status.value === 'waiting') return { icon: RefreshCw, class: 'border-input bg-background' }
  return { icon: sync.status.value === 'offline' ? CloudOff : TriangleAlert, class: 'border-destructive bg-destructive text-white' }
})

/** There is something to explain. */
const help = computed(() => text.value.advice !== null || !!refused.value)
const helping = ref(false)
watch(help, (needed) => {
  if (!needed) helping.value = false
})

const { state: screenLock } = useScreenLock()
const now = useMinute()
const mayGoOff = computed(() => (screenLock.value === 'missing' || screenLock.value === 'refused') && !isAutoLockOff(now.value))
const explainingScreen = ref(false)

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
  <!-- As tall in every state: what is below must not move under a finger. What to do is one tap away. -->
  <section aria-label="Sincronizzazione" class="border-b bg-muted px-6 py-3">
    <div class="flex flex-col gap-x-4 gap-y-2 whitespace-nowrap md:flex-row md:items-center">
      <div :class="['relative flex h-12 items-center gap-2 self-start rounded-full border-2 px-4', look.class]">
        <component :is="look.icon" aria-hidden="true" class="size-7 shrink-0" />
        <div>
          <p :class="['font-bold', help && 'leading-5.5', sync.status.value === 'waiting' ? 'text-lg' : help ? 'text-xl' : 'text-2xl']">{{ text.label }}</p>
          <!-- The whole pill is the button. -->
          <button
            v-if="help"
            type="button"
            class="block touch-manipulation text-base leading-4.5 font-medium underline underline-offset-2 outline-none after:absolute after:-inset-0.5 after:rounded-full focus-visible:after:ring-3 focus-visible:after:ring-ring focus-visible:after:ring-offset-2"
            @click="helping = true"
          >
            {{ refused ? `Operazioni rifiutate: ${refused}` : 'Cosa fare?' }}
          </button>
        </div>
      </div>
      <div class="flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-2 md:contents">
        <!-- Always as tall as its three lines. -->
        <div class="relative flex h-15 min-w-0 flex-col justify-center text-base leading-5 md:-my-1.5">
          <p>
            <!-- The whole word only where there is room for it, for the date and for what comes next. -->
            Ultima sinc<span :class="$slots.default ? 'max-md:sr-only lg:max-xl:sr-only' : 'max-[23rem]:sr-only'">ronizzazione</span>: <strong class="tabular-nums">{{ syncedAt }}</strong>
          </p>
          <p>Operazioni in coda: <strong class="tabular-nums">{{ queued ?? '…' }}</strong></p>
          <p v-if="keepOpen" class="font-bold">Lascia aperta l'app</p>
          <!-- All the three lines are the button. No longer than the line above, or on a phone what is beside would go below. -->
          <button
            v-else-if="mayGoOff"
            type="button"
            class="touch-manipulation self-start font-bold underline underline-offset-2 outline-none after:absolute after:inset-0 after:rounded-md focus-visible:after:ring-3 focus-visible:after:ring-ring"
            @click="explainingScreen = true"
          >
            Schermo: leggi qui
          </button>
        </div>
        <slot />
      </div>
    </div>
    <p role="status" class="sr-only">{{ announcement }}</p>

    <ScreenHelp v-model:open="explainingScreen" />
    <Dialog v-model:open="helping">
      <DialogContent :aria-describedby="undefined">
        <DialogHeader>
          <DialogTitle class="pr-12">{{ text.advice ? text.label : 'Operazioni rifiutate' }}</DialogTitle>
        </DialogHeader>
        <p v-if="text.advice">{{ text.advice }}</p>
        <p v-if="refused" class="font-bold text-destructive">
          Operazioni rifiutate dal server: {{ refused }}. Restano salvate qui: non eliminare l'app e avvisa chi la gestisce.
        </p>
        <DialogFooter>
          <Button type="button" variant="outline" @click="helping = false">Chiudi</Button>
          <Button v-if="sync.status.value === 'signed-out'" type="button" :disabled="checking" @click="signIn">
            Accedi di nuovo
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </section>
</template>
