<script setup lang="ts">
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import QrTrialCode from '../components/QrTrialCode.vue'
import QrTrialReader from '../components/QrTrialReader.vue'
</script>

<template>
  <!-- The hidden tab leaves the page, so the camera goes off. -->
  <Tabs as="main" default-value="read" class="grow gap-6 p-4 md:px-6">
    <div class="flex flex-wrap items-center gap-x-6 gap-y-3">
      <h1 class="text-2xl font-bold">Prova QR</h1>
      <TabsList aria-label="Che cosa fa questo dispositivo" class="max-sm:order-last max-sm:w-full">
        <TabsTrigger value="read">Leggi</TabsTrigger>
        <TabsTrigger value="show">Mostra</TabsTrigger>
      </TabsList>
      <Button as-child variant="outline" class="ml-auto">
        <RouterLink to="/">Torna all'app</RouterLink>
      </Button>
    </div>
    <TabsContent value="read"><QrTrialReader /></TabsContent>
    <TabsContent value="show"><QrTrialCode /></TabsContent>
  </Tabs>
</template>
