<script setup lang="ts">
import { ref } from 'vue'
import { useRouter } from 'vue-router'
import { useSession } from '../injection'

defineProps<{ title: string }>()

const session = useSession()
const router = useRouter()
const problem = ref<string | null>(null)
const busy = ref(false)

async function logout() {
  busy.value = true
  problem.value = await session.logout()
  busy.value = false
  if (!problem.value) await router.push('/')
}
</script>

<template>
  <header class="flex flex-wrap items-center gap-4 border-b border-stone-300 bg-white px-6 py-3">
    <h1 class="text-2xl font-bold">{{ title }}</h1>
    <span class="ml-auto">{{ session.user.value?.username }}</span>
    <button
      type="button"
      class="min-h-12 rounded-lg border border-stone-500 px-5 font-semibold disabled:opacity-60"
      :disabled="busy"
      @click="logout"
    >
      Esci
    </button>
  </header>
  <p v-if="problem" role="alert" class="bg-red-100 px-6 py-3 font-semibold text-red-900">{{ problem }}</p>
  <main class="p-6">
    <slot />
  </main>
</template>
