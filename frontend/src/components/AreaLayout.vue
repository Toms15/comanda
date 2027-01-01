<script setup lang="ts">
import { ref, shallowRef } from 'vue'
import { CircleAlert } from '@lucide/vue'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { useLocalStore, useSession, useSync, useUpdate } from '../injection'
import { leave, type Leaving } from '../leaving'
import LeaveDialog from './LeaveDialog.vue'
import UpdateButton from './UpdateButton.vue'

/**
 * With `fill`, on a large screen the page is as tall as the screen and what is inside scrolls on its own. `crowded`: the header
 * has no room for the trial of the QR codes, which is then up to the area. On a small screen, where the page scrolls, it stays in sight.
 */
defineProps<{ title: string; fill?: boolean; crowded?: boolean }>()

const session = useSession()
const store = useLocalStore()
const sync = useSync()
const { available: updateAvailable } = useUpdate()
const problem = ref<string | null>(null)
const busy = ref(false)

/** What the user has to be told before leaving. */
const staying = shallowRef<Extract<Leaving, { state: 'unsent' | 'unknown' }> | null>(null)

/** `accepted`: the operations refused by the server stay here. */
async function logout(accepted: boolean) {
  busy.value = true
  problem.value = null
  const outcome = await leave({ session, store, sync }, accepted)
  staying.value = outcome.state === 'unsent' || outcome.state === 'unknown' ? outcome : null
  problem.value = outcome.state === 'failed' ? outcome.problem : null
  busy.value = false
}
</script>

<template>
  <!-- With `fill`, header and status share one row: every line of height goes to the work. -->
  <div :class="[fill && 'lg:flex lg:items-center lg:border-b lg:bg-muted lg:px-6 lg:py-2', crowded ? 'max-lg:contents lg:gap-3' : 'lg:gap-4']">
    <header :class="['flex flex-wrap items-center gap-4 border-b px-6 py-3 max-sm:gap-2', fill && 'lg:contents', crowded && 'sticky-header max-[24rem]:gap-1 max-[24rem]:px-3 max-[24rem]:[&_button]:px-2 max-[24rem]:[&_button]:text-base']">
      <slot name="title"><h1 class="text-2xl font-bold">{{ title }}</h1></slot>
      <span :class="['ml-auto min-w-0 lg:order-3', !updateAvailable && 'truncate']">
        <template v-if="!updateAvailable">{{ session.user.value?.username }}</template>
        <UpdateButton />
      </span>
      <Button v-if="fill && !crowded" as-child variant="outline" class="hidden px-3 lg:order-3 lg:inline-flex">
        <RouterLink to="/prova-qr"><span>Prova<span class="sr-only"> lettura</span> QR</span></RouterLink>
      </Button>
      <Button type="button" variant="outline" class="lg:order-3" :disabled="busy" @click="logout(false)">Esci</Button>
    </header>
    <slot name="status" />
  </div>
  <div v-if="problem" class="px-6 pt-6">
    <Alert variant="destructive">
      <CircleAlert aria-hidden="true" />
      <AlertDescription>{{ problem }}</AlertDescription>
    </Alert>
  </div>
  <LeaveDialog v-if="staying" :leaving="staying" :busy="busy" @close="staying = null" @leave="logout(true)" />
  <!-- While the user is leaving nothing can be added: it would stay behind. -->
  <main :inert="busy" :class="['grow p-6', fill && 'relative lg:flex lg:min-h-0 lg:basis-0 lg:flex-col lg:overflow-y-auto lg:py-3']">
    <slot />
    <Button as-child variant="outline" :class="fill && 'lg:hidden'">
      <RouterLink to="/prova-qr">Prova lettura QR</RouterLink>
    </Button>
  </main>
</template>
