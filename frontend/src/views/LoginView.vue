<script setup lang="ts">
import { ref } from 'vue'
import { useRouter } from 'vue-router'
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
  <main class="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-6 p-6">
    <h1 class="text-3xl font-bold">Accedi a Comanda</h1>
    <form class="flex flex-col gap-5" @submit.prevent="submit">
      <label class="flex flex-col gap-2 font-semibold">
        Nome utente
        <input
          v-model="username"
          name="username"
          autocomplete="username"
          autocapitalize="none"
          autocorrect="off"
          spellcheck="false"
          required
          class="min-h-12 rounded-lg border border-stone-500 bg-white px-4 font-normal"
        />
      </label>
      <label class="flex flex-col gap-2 font-semibold">
        Password
        <input
          v-model="password"
          type="password"
          name="password"
          autocomplete="current-password"
          required
          class="min-h-12 rounded-lg border border-stone-500 bg-white px-4 font-normal"
        />
      </label>
      <p v-if="problem" role="alert" class="rounded-lg bg-red-100 p-4 font-semibold text-red-900">{{ problem }}</p>
      <button
        type="submit"
        class="min-h-14 rounded-lg bg-emerald-800 px-6 text-xl font-bold text-white disabled:opacity-60"
        :disabled="busy"
      >
        {{ busy ? 'Accesso in corso…' : 'Accedi' }}
      </button>
    </form>
  </main>
</template>
