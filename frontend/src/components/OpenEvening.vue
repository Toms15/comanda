<script setup lang="ts">
import { computed, ref } from 'vue'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { useLocalStore, useSync } from '../injection'
import { useLive } from '../live'

const store = useLocalStore()
const sync = useSync()

const state = useLive(store.syncState)
/** The evening may already be open on the server, and this device cannot know. */
const neverSynced = computed(() => state.value?.syncedAt === null)

const firstNumber = ref('')
const problem = ref<string | null>(null)
const busy = ref(false)

async function open() {
  if (busy.value) return
  const typed = firstNumber.value.trim()
  if (!/^\d{1,6}$/.test(typed) || Number(typed) === 0) {
    problem.value = 'Scrivi il numero stampato sul primo foglietto, da 1 a 999999.'
    return
  }
  busy.value = true
  problem.value = null
  try {
    await store.openEvening(Number(typed))
    sync.now()
  } catch (error) {
    console.error('Evening not saved', error)
    problem.value = "Non è stato possibile salvare la serata su questo dispositivo. Riprova. Se succede ancora, chiudi l'app e riaprila."
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <Card class="mx-auto mb-6 w-full max-w-lg">
    <CardHeader>
      <CardTitle as="h2">Apri la serata</CardTitle>
    </CardHeader>
    <CardContent>
      <form novalidate @submit.prevent="open">
        <FieldGroup>
          <p v-if="neverSynced" class="font-medium">
            Questo dispositivo non ha ancora ricevuto i dati dal server. Se la serata è già aperta, aspetta che arrivi da sola.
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
              È il numero stampato sul primo foglietto del blocco. Gli ordini proseguono da lì.
            </FieldDescription>
          </Field>
          <Button type="submit" size="lg" :disabled="busy">Apri serata</Button>
        </FieldGroup>
      </form>
    </CardContent>
  </Card>
</template>
