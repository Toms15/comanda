<script setup lang="ts">
import { computed, ref } from 'vue'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { useLocalStore, useSync } from '../injection'
import { useLive } from '../live'
import { useSaving } from '../saving'
import { formatDate } from '../sync-text'
import ReopenEvening from './ReopenEvening.vue'
import SavingProblem from './SavingProblem.vue'

/** `waiting`: an order had been started when the evening was closed on another device. */
defineProps<{ waiting: boolean }>()

const store = useLocalStore()
const sync = useSync()

const state = useLive(store.syncState)
/** The evening may already be open on the server, and this device cannot know. */
const neverSynced = computed(() => state.value?.syncedAt === null)

/** The last one, now closed. Null if there has never been one. */
const previous = useLive(store.closedEvening)
const reopening = ref(false)

/** Null until the cashier touches it: the number proposed goes on from the last evening. */
const typed = ref<string | null>(null)
const firstNumber = computed({
  get: () => typed.value ?? previous.value?.nextNumber.toString() ?? '',
  set: (value: string) => (typed.value = value),
})
const problem = ref<string | null>(null)
const { busy, slow, failed, save } = useSaving()

async function open() {
  const number = firstNumber.value.trim()
  problem.value = /^\d{1,6}$/.test(number) && Number(number) > 0 ? null : 'Scrivi il numero stampato sul primo foglietto, da 1 a 999999.'
  if (problem.value) return
  await save(() => store.openEvening(Number(number)))
  sync.now()
}
</script>

<template>
  <Card class="mx-auto mb-6 w-full max-w-lg">
    <CardHeader>
      <CardTitle as="h2">{{ previous ? 'Apri una nuova serata' : 'Apri la serata' }}</CardTitle>
    </CardHeader>
    <CardContent>
      <form novalidate @submit.prevent="open">
        <FieldGroup>
          <p v-if="neverSynced" class="font-medium">
            Questo dispositivo non ha ancora ricevuto i dati dal server. Se la serata è già aperta, aspetta che arrivi da sola.
          </p>
          <p v-if="waiting" role="alert" class="rounded-md border-2 border-foreground bg-note px-3 py-2 font-semibold">
            La serata è stata chiusa. L'ordine che stavi facendo non è perso: lo ritrovi appena riapri la serata o ne apri un'altra.
          </p>
          <Field :data-invalid="problem !== null">
            <FieldLabel for="first-number">Numero del primo foglietto</FieldLabel>
            <Input
              id="first-number"
              v-model="firstNumber"
              inputmode="numeric"
              autocomplete="off"
              maxlength="6"
              class="h-16 text-3xl font-bold tabular-nums"
              :aria-invalid="problem !== null"
              :aria-describedby="problem ? 'first-number-problem' : 'first-number-help'"
            />
            <FieldError v-if="problem" id="first-number-problem">{{ problem }}</FieldError>
            <FieldDescription v-else id="first-number-help">
              <template v-if="previous && typed === null">Prosegue dalla serata precedente. Se il blocco è nuovo, scrivi il suo primo numero.</template>
              <template v-else>È il numero stampato sul primo foglietto del blocco. Gli ordini proseguono da lì.</template>
            </FieldDescription>
          </Field>
          <SavingProblem :slow="slow" :failed="failed" />
          <Button type="submit" size="lg" class="touch-manipulation" :disabled="busy">Apri serata</Button>
        </FieldGroup>
      </form>
      <div v-if="previous" class="mt-6 flex flex-col gap-3 border-t pt-4">
        <p>Hai chiuso per errore la serata di {{ formatDate(previous.openedAt) }}?</p>
        <Button type="button" variant="outline" size="lg" class="touch-manipulation" :disabled="busy" @click="reopening = true">Riapri l'ultima serata…</Button>
        <ReopenEvening :open="reopening" :evening="previous" @close="reopening = false" />
      </div>
    </CardContent>
  </Card>
</template>
