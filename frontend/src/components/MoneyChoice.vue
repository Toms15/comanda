<script setup lang="ts">
import { computed } from 'vue'
import { formatPrice } from '../money'
import { OUTCOMES, type Money } from '../operations'
import { OUTCOME_TEXT } from '../status-text'
import ChoiceButtons from './ChoiceButtons.vue'

/** What became of the money of a delivered order. */
const props = defineProps<{ cents: number }>()
const money = defineModel<Money | null>({ required: true })
const options = OUTCOMES.map((value) => ({ value, label: OUTCOME_TEXT[value] }))
const effect = computed(() => {
  const amount = `${formatPrice(props.cents)}\u00a0€`
  if (money.value === null) return "Scegli che fine hanno fatto i soldi: da questo dipende l'incasso."
  return money.value === 'refunded' ? `I ${amount} sono tornati al cliente: non contano nell'incasso.` : `I ${amount} restano nel cassetto: contano nell'incasso.`
})
</script>

<template>
  <ChoiceButtons v-model="money" labelledby="money-question" :options="options" />
  <!-- As tall whatever it says. -->
  <p role="status" class="min-h-14 leading-7">{{ effect }}</p>
</template>
