<script setup lang="ts">
import { ref } from 'vue'
import { useRouter } from 'vue-router'
import { CircleAlert } from '@lucide/vue'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { useSession } from '../injection'

const session = useSession()
const router = useRouter()
const username = ref('')
const password = ref('')
const problem = ref<string | null>(null)
const busy = ref(false)

async function submit() {
  if (busy.value) return
  busy.value = true
  problem.value = await session.login(username.value, password.value)
  busy.value = false
  if (!problem.value) await router.push('/')
}
</script>

<template>
  <main class="flex min-h-dvh items-center justify-center p-6 md:p-10">
    <Card class="w-full max-w-md">
      <CardHeader>
        <CardTitle as="h1">Accedi a Comanda</CardTitle>
      </CardHeader>
      <CardContent>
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
      </CardContent>
    </Card>
  </main>
</template>
