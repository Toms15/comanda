<script setup lang="ts">
import { Share, SquarePlus } from '@lucide/vue'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'

defineEmits<{ skip: [] }>()
</script>

<template>
  <main class="flex grow items-center justify-center p-6 md:p-10">
    <Card class="w-full max-w-xl">
      <CardHeader>
        <CardTitle as="h1">Aggiungi Comanda alla schermata Home</CardTitle>
      </CardHeader>
      <CardContent class="flex flex-col gap-6">
        <p>Solo l'app installata è pensata per lavorare anche senza rete.</p>
        <ol class="flex list-decimal flex-col gap-4 pl-7">
          <li>
            Tocca
            <Share class="mx-1 inline size-6 align-text-bottom" aria-hidden="true" />
            <strong>Condividi</strong> nella barra del browser. Se non lo vedi, tocca prima i tre puntini.
          </li>
          <li>
            Scorri e scegli
            <SquarePlus class="mx-1 inline size-6 align-text-bottom" aria-hidden="true" />
            <strong>Aggiungi alla schermata Home</strong>. Se c'è <strong>Apri come app web</strong>, lascialo
            attivo.
          </li>
          <li>Apri <strong>Comanda</strong> dalla nuova icona.</li>
        </ol>
        <p class="font-semibold">
          Accedi dall'app installata: l'accesso fatto nel browser lì non vale.
        </p>
        <p class="text-muted-foreground">Se la voce non compare, apri questa pagina in Safari.</p>
        <Button type="button" variant="outline" class="whitespace-normal" @click="$emit('skip')">
          Continua nel browser
        </Button>
      </CardContent>
    </Card>
  </main>
</template>
