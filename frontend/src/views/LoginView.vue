<script setup lang="ts">
import { ref } from 'vue'
import { CircleAlert, TriangleAlert } from '@lucide/vue'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { describeClaims } from '../claim-text'
import { useLocalStore, useSession } from '../injection'
import { useLive } from '../live'

const session = useSession()
const claims = useLive(useLocalStore().claims)
const username = ref('')
const password = ref('')
const problem = ref<string | null>(null)
const busy = ref(false)

async function submit() {
  if (busy.value) return
  busy.value = true
  problem.value = null
  problem.value = await session.login(username.value, password.value)
  busy.value = false
}
</script>

<template>
  <main class="flex grow items-center justify-center p-6 md:p-10">
    <Card class="w-full max-w-md">
      <CardHeader>
        <CardTitle as="h1">Accedi a Comanda</CardTitle>
      </CardHeader>
      <CardContent>
        <Alert v-if="claims?.length" role="status" class="mb-6 border-2 border-foreground bg-note">
          <TriangleAlert aria-hidden="true" />
          <AlertDescription class="text-foreground">
            <p class="font-semibold">{{ describeClaims(claims) }}</p>
            <p>Dopo l'accesso {{ claims[0]!.count === 1 ? 'parte da sola' : 'partono da sole' }}. Password dimenticata? Chi gestisce l'app può cambiarla: qui non si perde nulla.</p>
          </AlertDescription>
        </Alert>
        <form @submit.prevent="submit">
          <FieldGroup>
            <Field>
              <FieldLabel for="username">Nome utente</FieldLabel>
              <Input
                id="username"
                v-model="username"
                name="username"
                autocomplete="username"
                autocapitalize="none"
                autocorrect="off"
                spellcheck="false"
                required
              />
            </Field>
            <Field>
              <FieldLabel for="password">Password</FieldLabel>
              <Input
                id="password"
                v-model="password"
                type="password"
                name="password"
                autocomplete="current-password"
                required
              />
            </Field>
            <Alert v-if="problem" variant="destructive">
              <CircleAlert aria-hidden="true" />
              <AlertDescription>{{ problem }}</AlertDescription>
            </Alert>
            <Button type="submit" size="lg" :disabled="busy">
              {{ busy ? 'Accesso in corso…' : 'Accedi' }}
            </Button>
          </FieldGroup>
        </form>
        <Button as-child variant="link" class="mt-4 w-full">
          <RouterLink to="/prova-qr">Prova lettura QR</RouterLink>
        </Button>
      </CardContent>
    </Card>
  </main>
</template>
