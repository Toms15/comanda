<script setup lang="ts">
import { ref } from 'vue'
import { useRouter } from 'vue-router'
import { CircleAlert } from '@lucide/vue'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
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
  <header class="flex flex-wrap items-center gap-4 border-b px-6 py-3">
    <h1 class="text-2xl font-bold">{{ title }}</h1>
    <span class="ml-auto">{{ session.user.value?.username }}</span>
    <Button type="button" variant="outline" :disabled="busy" @click="logout">Esci</Button>
  </header>
  <div v-if="problem" class="px-6 pt-6">
    <Alert variant="destructive">
      <CircleAlert aria-hidden="true" />
      <AlertDescription>{{ problem }}</AlertDescription>
    </Alert>
  </div>
  <main class="p-6">
    <slot />
  </main>
</template>
