<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef } from 'vue'
import { CircleAlert, CircleCheck, Hourglass, Minus } from '@lucide/vue'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { addProduct, countAll, removeOne, totalCents, type Line } from '../cart'
import { useLocalStore, useSync } from '../injection'
import type { Evening, NewOrder } from '../local-store'
import { formatPrice } from '../money'
import type { Product } from '../on-sale'
import { MAX_CUSTOMER_LENGTH } from '../operations'
import ProductGrid from './ProductGrid.vue'

const SLOW_MS = 4000

const props = defineProps<{ evening: Evening }>()
const store = useLocalStore()
const sync = useSync()

/** The order being prepared. Its id does not change until it is saved: that is why confirming twice creates one order. */
const id = ref(crypto.randomUUID() as string)
const lines = ref<Line[]>([])
const customer = ref('')
const total = computed(() => totalCents(lines.value))

const confirmed = ref<NewOrder | null>(null)
const nameMissing = ref(false)
const failed = ref(false)
/** The device is taking too long, and may never answer. Until it does, nobody knows whether the order is saved. */
const slow = ref(false)
const busy = ref(false)
const cart = useTemplateRef<HTMLElement>('cart')

function add(product: Product) {
  // While saving, what is on the screen is what is being confirmed.
  if (busy.value) return
  confirmed.value = null
  lines.value = addProduct(lines.value, product)
}

async function confirm() {
  if (busy.value || lines.value.length === 0) return
  nameMissing.value = !customer.value.trim()
  if (nameMissing.value) {
    await nextTick()
    document.getElementById('customer')?.focus()
    return
  }
  busy.value = true
  failed.value = false
  const order = { id: id.value, number: props.evening.nextNumber, customer: customer.value.trim(), lines: lines.value }
  const timer = setTimeout(() => (slow.value = true), SLOW_MS)
  try {
    await store.confirmOrder(order)
    confirmed.value = order
    id.value = crypto.randomUUID()
    lines.value = []
    customer.value = ''
    sync.now()
  } catch (error) {
    console.error('Order not saved', error)
    failed.value = true
  } finally {
    clearTimeout(timer)
    slow.value = false
    busy.value = false
  }
}
</script>

<template>
  <div class="mb-6 gap-6 lg:flex lg:items-start">
    <ProductGrid :lines="lines" class="min-w-0 grow" @add="add" />

    <section ref="cart" aria-labelledby="cart-title" class="shrink-0 scroll-mt-4 lg:sticky lg:top-4 lg:w-96">
      <Card class="gap-4 py-4 lg:max-h-[calc(100dvh-13rem)] lg:min-h-96">
        <CardHeader class="px-4">
          <CardTitle id="cart-title" as="h2" class="flex items-baseline justify-between gap-4">
            <span>Foglietto n.</span>
            <span class="text-4xl tabular-nums">{{ evening.nextNumber }}</span>
          </CardTitle>
        </CardHeader>

        <CardContent class="min-h-16 grow overflow-y-auto border-y px-4">
          <ul v-if="lines.length > 0" aria-label="Carrello" class="divide-y">
            <li v-for="(line, index) in lines" :key="`${line.productId} ${line.priceCents} ${line.name}`" class="flex items-center gap-3 py-2">
              <span class="min-w-0 grow">
                <span class="block leading-tight font-semibold wrap-anywhere">{{ line.quantity }} × {{ line.name }}</span>
                <span class="tabular-nums">{{ formatPrice(line.priceCents * line.quantity) }} €</span>
              </span>
              <Button
                type="button"
                variant="outline"
                size="icon"
                :aria-label="`Togli un ${line.name}`"
                :disabled="busy"
                @click="lines = removeOne(lines, index)"
              >
                <Minus aria-hidden="true" />
              </Button>
            </li>
          </ul>
          <p v-else-if="!confirmed" class="py-4 text-muted-foreground">Tocca i prodotti per aggiungerli.</p>
          <!-- Always in the page, so that screen readers announce what appears in it. -->
          <div role="status">
            <div v-if="confirmed" class="my-3 rounded-lg border-2 border-success p-3">
              <p class="flex items-center gap-2 font-bold text-success">
                <CircleCheck aria-hidden="true" class="size-6 shrink-0" /> Ordine confermato
              </p>
              <p class="text-4xl font-bold tabular-nums">n. {{ confirmed.number }}</p>
              <p class="text-2xl leading-tight font-semibold wrap-anywhere">{{ confirmed.customer }}</p>
              <p class="tabular-nums">{{ formatPrice(totalCents(confirmed.lines)) }} €</p>
            </div>
          </div>
        </CardContent>

        <CardContent class="flex flex-col gap-3 px-4">
          <p class="flex items-baseline justify-between gap-4 text-xl font-semibold" aria-live="polite">
            <span>Totale</span>
            <strong class="text-4xl tabular-nums">{{ formatPrice(total) }} €</strong>
          </p>
          <Field :data-invalid="nameMissing" class="gap-1">
            <FieldLabel for="customer">Nome del cliente</FieldLabel>
            <Input
              id="customer"
              v-model="customer"
              autocomplete="off"
              autocapitalize="words"
              autocorrect="off"
              spellcheck="false"
              enterkeyhint="done"
              :maxlength="MAX_CUSTOMER_LENGTH"
              :disabled="busy"
              :aria-invalid="nameMissing"
              :aria-describedby="nameMissing ? 'customer-problem' : undefined"
              @update:model-value="nameMissing = false"
              @keydown.enter="($event.target as HTMLElement).blur()"
            />
            <FieldError v-if="nameMissing" id="customer-problem">Scrivi il nome del cliente.</FieldError>
          </Field>
          <Alert v-if="slow">
            <Hourglass aria-hidden="true" />
            <AlertDescription>
              Sto ancora salvando: aspetta. Se non cambia nulla, chiudi l'app e riaprila, senza eliminarla. Se propone ancora
              il foglietto n. {{ evening.nextNumber }}, rifai l'ordine; altrimenti è già salvato.
            </AlertDescription>
          </Alert>
          <Alert v-if="failed" variant="destructive">
            <CircleAlert aria-hidden="true" />
            <AlertDescription>L'ordine non è stato salvato. Il carrello è ancora qui: tocca di nuovo «Conferma ordine».</AlertDescription>
          </Alert>
          <Button type="button" size="lg" class="touch-manipulation" :disabled="busy || lines.length === 0" @click="confirm">
            Conferma ordine
          </Button>
        </CardContent>
      </Card>
    </section>

    <!-- On a small screen the cart is below the products. -->
    <div v-if="lines.length > 0" class="sticky bottom-0 -mx-6 mt-4 border-t bg-background px-6 py-3 lg:hidden">
      <Button type="button" size="lg" class="w-full justify-between" @click="cart?.scrollIntoView()">
        <span>Carrello ({{ countAll(lines) }})</span>
        <span class="tabular-nums">{{ formatPrice(total) }} €</span>
      </Button>
    </div>
  </div>
</template>
