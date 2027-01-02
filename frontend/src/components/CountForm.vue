<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { TriangleAlert } from '@lucide/vue'
import { Button } from '@/components/ui/button'
import { DialogFooter } from '@/components/ui/dialog'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { formatDifference, readCounted } from '../counting'
import { MAX_COUNTED } from '../operations'
import { useSettling } from '../settling'

/**
 * What the operator and the admin fill in to count a product. `stock` is the one known now: it may change while they count.
 * `missing`: why it may not be all. What went wrong goes in the slot, and `problem`
 * changes with it.
 */
const props = defineProps<{ stock: number; undelivered: number; closed: boolean; missing: string[]; busy: boolean; problem: string }>()
/** `seen` is the stock on the screen. */
const emit = defineEmits<{ count: [counted: number, seen: number]; close: [] }>()

const typed = ref('')
const counted = computed(() => readCounted(typed.value))
const difference = computed(() => (counted.value === null ? null : counted.value - props.stock))
/** The stock when they began to type, if it has changed since. */
const before = ref<number | null>(null)
watch(typed, (now) => now || (before.value = null))
watch(
  () => props.stock,
  (_, old) => {
    if (typed.value && before.value === null) before.value = old
  },
)

/** A finger on its way to the button must not confirm a difference that nobody has read, nor find the button moved: every text above it is here. */
const settling = useSettling(
  () => true,
  () => [props.closed, props.stock, props.undelivered, props.problem, ...props.missing].join('\n'),
  700,
)

const outcome = computed(() => {
  if (!typed.value.trim()) return 'Scrivi quanti pezzi hai contato, oppure 0 se non ce ne sono.'
  if (counted.value === null) return `Scrivi un numero da 0 a ${MAX_COUNTED}.`
  if (difference.value === 0) return 'È uguale alla giacenza: non c\'è niente da registrare.'
  if (before.value !== null && before.value !== props.stock) return `La giacenza è cambiata da ${before.value} a ${props.stock} mentre contavi: controlla la differenza.`
  return `La giacenza passa da ${props.stock} a ${counted.value}.`
})
const rows = computed(() => [
  { name: 'Giacenza', value: String(props.stock) },
  { name: 'Contati', value: counted.value === null ? '–' : String(counted.value) },
  { name: 'Differenza', value: difference.value === null ? '–' : difference.value === 0 ? '0' : formatDifference(difference.value) },
])

function submit() {
  if (settling.value || props.busy || counted.value === null || difference.value === 0) return
  emit('count', counted.value, props.stock)
}
</script>

<template>
  <div v-if="!closed" class="flex flex-col gap-4">
    <p role="status">Si conta solo a serata chiusa, e qui ne risulta una aperta. Se la cassa l'ha già chiusa, la chiusura deve ancora arrivare: aspetta la rete. Se la cassa non ne ha nessuna aperta, cerchi «Serata da chiudere…» in fondo a «Ordini».</p>
    <DialogFooter :inert="settling || busy">
      <Button type="button" variant="outline" size="lg" class="touch-manipulation" @click="emit('close')">Chiudi</Button>
    </DialogFooter>
  </div>
  <form v-else novalidate class="flex min-w-0 flex-col gap-4" @submit.prevent="submit">
    <div v-if="missing.length > 0" role="status" class="flex gap-2 rounded-md border-2 border-foreground bg-note px-3 py-2 text-base leading-snug compact:text-sm">
      <TriangleAlert aria-hidden="true" class="mt-0.5 size-6 shrink-0 compact:size-5" />
      <div class="min-w-0">
        <strong class="block">Possono mancare dei dati</strong>
        <p v-for="text in missing" :key="text">{{ text }}</p>
        <p>Una vendita già fatta che arriva dopo il conteggio viene tolta una seconda volta. Se puoi aspetta, oppure riconta dopo.</p>
        <slot name="missing" />
      </div>
    </div>
    <p v-if="undelivered > 0" class="text-base leading-snug compact:text-sm">
      <strong>{{ undelivered === 1 ? '1 pezzo è già venduto ma non ancora consegnato' : `${undelivered} pezzi sono già venduti ma non ancora consegnati` }}.</strong>
      {{ undelivered === 1 ? 'È già tolto dalla giacenza: non contarlo.' : 'Sono già tolti dalla giacenza: non contarli.' }}
    </p>
    <Field>
      <FieldLabel for="counted">Quanti pezzi ci sono davvero?</FieldLabel>
      <Input
        id="counted"
        v-model="typed"
        inputmode="numeric"
        autocomplete="off"
        maxlength="5"
        class="h-16 text-3xl font-bold tabular-nums compact:h-10 compact:text-lg"
        :readonly="busy"
        :aria-invalid="typed.trim() !== '' && counted === null"
        aria-describedby="counted-outcome"
      />
    </Field>
    <dl class="grid grid-cols-3 gap-2 rounded-lg bg-muted p-3 text-center">
      <div v-for="{ name, value } in rows" :key="name" class="min-w-0">
        <dt class="text-base leading-tight compact:text-sm">{{ name }}</dt>
        <dd class="text-2xl leading-tight font-bold tabular-nums compact:text-xl">{{ value }}</dd>
      </div>
    </dl>
    <!-- As tall whatever it says. -->
    <p id="counted-outcome" role="status" class="min-h-14 leading-7 font-semibold compact:min-h-10 compact:leading-5">{{ outcome }}</p>
    <slot />
    <DialogFooter :inert="settling || busy">
      <Button type="button" variant="outline" size="lg" class="touch-manipulation" @click="emit('close')">Annulla</Button>
      <Button type="submit" size="lg" class="touch-manipulation" :disabled="!difference">{{ difference ? `Registra ${formatDifference(difference)}` : 'Registra' }}</Button>
    </DialogFooter>
  </form>
</template>
