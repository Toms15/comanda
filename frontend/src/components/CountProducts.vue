<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { CircleCheck } from '@lucide/vue'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldLabel } from '@/components/ui/field'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { missingOnServer } from '../counting'
import type { Category, PriceList } from '../price-list'
import { atTime } from '../sync-text'
import CountForm from './CountForm.vue'

/** The count made by the admin, one product after the other. It is the server that says whether it can be done. */
const props = defineProps<{ categories: readonly Category[]; priceList: PriceList; now: number }>()
const emit = defineEmits<{ close: [] }>()

const { stand, uncertain } = props.priceList
/** Also those not on sale: there may be some left. Without a quantity there is nothing to compare with. */
const groups = computed(() =>
  props.categories.map((category) => ({ ...category, products: category.products.filter(({ initialQuantity }) => initialQuantity !== null) })).filter(({ products }) => products.length > 0),
)
const chosen = ref<number | ''>('')
const product = computed(() => groups.value.flatMap(({ products }) => products).find(({ id }) => id === chosen.value))
const missing = computed(() => missingOnServer(stand.value.cashier, stand.value.operator, props.now, stand.value.awaited))

const busy = ref(false)
async function stopWaiting(id: number) {
  if (busy.value) return
  busy.value = true
  problem.value = (await props.priceList.stopWaiting(id)) ?? ''
  busy.value = false
}
const problem = ref('')
const problemText = ref<HTMLElement | null>(null)
/** On a phone it would come out behind the buttons, as if nothing had happened. */
watch(problem, () => problemText.value?.scrollIntoView({ block: 'center' }), { flush: 'post' })
const done = ref('')
/** Sent without an answer: the next list says whether it has been registered. */
let unsure: { id: number; counted: number; sequence: number } | null = null
/** Another count of the same product starts from an empty form. */
const turn = ref(0)

watch(chosen, (id) => {
  if (id === '') return
  problem.value = ''
  done.value = ''
  unsure = null
})

async function finish(name: string, text: string) {
  unsure = null
  problem.value = ''
  done.value = `${name}: ${text}`
  chosen.value = ''
  turn.value++
  await nextTick()
  document.getElementById('count-product')?.focus()
}

async function count(counted: number, seen: number) {
  const current = product.value
  if (!current || busy.value) return
  busy.value = true
  problem.value = ''
  const answer = await props.priceList.countStock({ id: current.id, stock: seen, lastAdjustment: current.lastAdjustment }, counted)
  busy.value = false
  if ('stock' in answer) {
    const { stock } = answer
    return finish(current.name, stock === counted ? `giacenza da ${seen} a ${stock}.` : `conteggio registrato, ma intanto la giacenza è cambiata e ora è ${stock}.`)
  }
  problem.value = answer.message
  unsure = answer.unsure ? { id: current.id, counted, sequence: current.lastAdjustment + 1 } : null
}

watch(uncertain, (still) => {
  if (still || !unsure || busy.value) return
  const current = product.value
  if (!current || current.id !== unsure.id) return
  if (current.lastAdjustment >= unsure.sequence && current.stock === unsure.counted) return void finish(current.name, `la giacenza ora è ${current.stock}, come hai contato.`)
  problem.value = 'Il server ora risponde, e la giacenza non è quella che hai contato. Controlla la differenza e conferma di nuovo.'
  unsure = null
})
</script>

<template>
  <Dialog open @update:open="!busy && emit('close')">
    <DialogContent :aria-describedby="undefined" :show-close-button="false" class="grid-cols-[minmax(0,1fr)]" @interact-outside.prevent>
      <DialogHeader>
        <DialogTitle>Conta i pezzi</DialogTitle>
      </DialogHeader>
      <p v-if="groups.length === 0">Nessun prodotto ha una scorta limitata, quindi non c'è una giacenza con cui confrontare i pezzi. Si imposta modificando il prodotto.</p>
      <template v-else-if="!stand.eveningOpen">
        <p v-if="done" role="status" class="flex items-start gap-2 font-semibold"><CircleCheck aria-hidden="true" class="mt-0.5 size-6 shrink-0 compact:size-5" /><span class="min-w-0 wrap-anywhere">{{ done }}</span></p>
        <Field>
          <FieldLabel for="count-product">Prodotto</FieldLabel>
          <NativeSelect id="count-product" v-model="chosen" :disabled="busy">
            <NativeSelectOption value="" disabled>Scegli un prodotto</NativeSelectOption>
            <optgroup v-for="category in groups" :key="category.id" :label="category.name">
              <NativeSelectOption v-for="item in category.products" :key="item.id" :value="item.id">{{ item.name }}{{ item.active ? '' : ' (non attivo)' }}</NativeSelectOption>
            </optgroup>
          </NativeSelect>
        </Field>
      </template>
      <CountForm
        v-if="groups.length > 0 && (product || stand.eveningOpen)"
        :key="`${chosen} ${turn}`"
        :stock="product?.stock ?? 0"
        :undelivered="product?.undelivered ?? 0"
        :closed="!stand.eveningOpen"
        :missing="missing"
        :busy="busy"
        :problem="problem"
        @count="count"
        @close="emit('close')"
      >
        <template v-if="stand.awaited.length > 0" #missing>
          <p>Se quel dispositivo è rotto o non tornerà più, smetti di aspettarlo. Se invece torna, i suoi dati sono accettati lo stesso.</p>
          <Button v-for="{ id, role, replacedAt } in stand.awaited" :key="id" type="button" variant="outline" class="mt-2 mr-2 touch-manipulation" :disabled="busy" @click="stopWaiting(id)">
            Non aspettare più {{ role === 'cashier' ? 'la cassa sostituita' : "l'operatore sostituito" }} {{ atTime(replacedAt, now) }}
          </Button>
        </template>
        <p v-if="problem" ref="problemText" role="alert" class="font-semibold text-destructive">{{ problem }}</p>
      </CountForm>
      <DialogFooter v-else>
        <Button type="button" variant="outline" size="lg" @click="emit('close')">Chiudi</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
