<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { TriangleAlert } from '@lucide/vue'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { BANKNOTES, changeFor } from '../change'
import { formatPrice, parseAmount } from '../money'

const props = defineProps<{ total: number; disabled?: boolean; large?: boolean }>()
/** What the customer has given, in cents. It never leaves the screen: it is neither saved nor sent. */
const received = defineModel<number | null>({ required: true })

const outcome = computed(() => (received.value === null ? null : changeFor(props.total, received.value)))
const isOther = computed(() => received.value !== null && received.value !== props.total && !BANKNOTES.includes(received.value))

const typing = ref(false)
const text = ref('')
const problem = ref<string | null>(null)
const id = `received-${props.large ? 'large' : 'small'}`

const look = (chosen: boolean, wide = false) => ({
  variant: chosen ? ('default' as const) : ('outline' as const),
  'aria-pressed': chosen,
  class: ['min-w-0 touch-manipulation px-0 tabular-nums', props.large ? 'min-h-14 text-xl' : 'text-base', wide && 'col-span-2', wide && !props.large && 'lg:col-span-1'],
})

async function openField() {
  text.value = isOther.value ? formatPrice(received.value!) : ''
  typing.value = true
  await nextTick()
  document.getElementById(id)?.focus()
}

function read(typed: string | number) {
  const amount = parseAmount(String(typed))
  problem.value = null
  received.value = 'cents' in amount ? amount.cents : null
}

/**
 * Only says what is wrong. The field stays where it is: leaving it is often the start of a tap on something else, and
 * nothing may move before that tap is over.
 */
function check() {
  const amount = parseAmount(text.value)
  problem.value = text.value.trim() && 'problem' in amount ? amount.problem : null
}

function backToBanknotes() {
  typing.value = false
  if (problem.value !== null) received.value = null
  problem.value = null
}
</script>

<template>
  <div role="group" aria-label="Resto" class="flex flex-col gap-2">
    <!-- As tall with the answer as without: the buttons below stay still. -->
    <p aria-live="polite" :class="['flex', large ? 'h-24 flex-col justify-center gap-2' : 'h-10 items-center justify-between gap-3 leading-tight']">
      <span v-if="problem" :id="`${id}-problem`" class="text-base leading-tight font-semibold text-destructive">{{ problem }}</span>
      <template v-else-if="outcome">
        <span :class="['tabular-nums', !large && 'text-base leading-tight']">Ricevuti {{ formatPrice(received!) }} €</span>
        <strong v-if="'change' in outcome" :class="['tabular-nums', large ? 'text-3xl leading-none sm:text-5xl' : 'text-xl whitespace-nowrap sm:text-2xl']">
          Resto {{ formatPrice(outcome.change) }} €
        </strong>
        <strong v-else :class="['flex items-center gap-2 text-destructive tabular-nums', large ? 'text-3xl leading-none sm:text-5xl' : 'text-xl whitespace-nowrap sm:text-2xl']">
          <TriangleAlert aria-hidden="true" :class="['shrink-0', large ? 'size-7 sm:size-9' : 'size-6']" />
          Mancano {{ formatPrice(outcome.missing) }} €
        </strong>
      </template>
      <span v-else>Quanti euro ha dato il cliente?</span>
    </p>

    <!-- As tall as the banknotes, which it takes the place of. -->
    <div v-if="typing" :class="['flex flex-col gap-2', !large && 'lg:flex-row']">
      <Input
        :id="id"
        v-model="text"
        inputmode="decimal"
        autocomplete="off"
        enterkeyhint="done"
        maxlength="12"
        aria-label="Importo ricevuto in euro"
        placeholder="Per esempio 37,50"
        :disabled="disabled"
        :aria-invalid="problem !== null"
        :aria-describedby="problem ? `${id}-problem` : undefined"
        :class="['tabular-nums', large && 'h-14 text-2xl']"
        @update:model-value="read"
        @blur="check"
        @keydown.enter="($event.target as HTMLElement).blur()"
      />
      <Button type="button" variant="outline" :class="['touch-manipulation', large ? 'min-h-14' : 'px-3 text-base']" :disabled="disabled" @click="backToBanknotes">
        Banconote
      </Button>
    </div>
    <div v-else :class="['grid grid-cols-4 gap-2', !large && 'lg:grid-cols-[1.35fr_repeat(5,minmax(0,1fr))_1.1fr] lg:gap-1']">
      <Button type="button" v-bind="look(received === total)" :disabled="disabled" @click="received = total">Esatto</Button>
      <Button
        v-for="banknote in BANKNOTES"
        :key="banknote"
        type="button"
        v-bind="look(received === banknote)"
        :disabled="disabled"
        @click="received = banknote"
      >
        <span>{{ banknote / 100 }}<span :class="!large && 'sr-only'"> €</span></span>
      </Button>
      <Button type="button" v-bind="look(isOther, true)" :disabled="disabled" @click="openField">
        <span>Altro<span class="sr-only"> importo</span></span>
      </Button>
    </div>
  </div>
</template>
