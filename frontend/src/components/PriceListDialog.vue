<script setup lang="ts">
import { computed, nextTick, reactive, ref, useTemplateRef } from 'vue'
import { CircleAlert } from '@lucide/vue'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldContent, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Switch } from '@/components/ui/switch'
import { explainStock, type Category, type PriceList, type Refusal } from '../price-list'
import type { Draft } from '../price-list-draft'

const props = defineProps<{ draft: Draft; categories: readonly Category[]; priceList: PriceList }>()
const emit = defineEmits<{ close: []; saved: [name: string] }>()

// Typing updates the draft itself, so it is still whole if this dialog goes away without being closed.
const draft = reactive(props.draft) as Draft
const refusal = ref<Refusal | null>(null)
const busy = ref(false)
const formElement = useTemplateRef<HTMLFormElement>('formElement')

const title = computed(() => {
  if (draft.kind === 'category') return draft.original ? 'Modifica categoria' : 'Nuova categoria'
  return draft.original ? 'Modifica prodotto' : 'Nuovo prodotto'
})

/** What happens to the stock with the quantity being typed, by the latest numbers of the server. */
const outcome = computed(() => {
  if (draft.kind !== 'product' || !draft.original) return null
  const id = draft.original.id
  const product = props.categories.flatMap(({ products }) => products).find((other) => other.id === id)
  return explainStock(draft.form.initial, product ?? draft.original)
})

/** Not while saving: a failure would go unseen, and the admin could not tell what was saved. */
function close() {
  if (!busy.value) emit('close')
}

async function submit() {
  if (busy.value) return
  const focused = document.activeElement
  // The fields turn off while saving: the focus must not fall out of the dialog.
  formElement.value?.querySelector<HTMLElement>('[type=submit]')?.focus({ preventScroll: true })
  busy.value = true
  refusal.value = null
  refusal.value =
    draft.kind === 'category'
      ? await props.priceList.saveCategory(draft.form, draft.original, draft.attempt)
      : await props.priceList.saveProduct(draft.form, draft.original, draft.attempt)
  busy.value = false
  if (!refusal.value) return emit('saved', draft.form.name.trim())
  await nextTick()
  const invalid = formElement.value?.querySelector<HTMLElement>('[aria-invalid=true]')
  if (invalid) return invalid.focus()
  if (formElement.value?.contains(focused)) (focused as HTMLElement).focus({ preventScroll: true })
  formElement.value?.querySelector('[data-slot=alert]')?.scrollIntoView({ block: 'center' })
}
</script>

<template>
  <Dialog open @update:open="close">
    <!-- A touch outside never throws away what the admin has typed. -->
    <DialogContent :aria-describedby="undefined" @interact-outside.prevent>
      <DialogHeader>
        <DialogTitle>{{ title }}</DialogTitle>
      </DialogHeader>
      <form ref="formElement" novalidate @submit.prevent="submit">
        <FieldGroup class="gap-5">
          <fieldset :disabled="busy" class="flex min-w-0 flex-col gap-5">
            <Field>
              <FieldLabel for="item-name">Nome</FieldLabel>
              <Input
                id="item-name"
                v-model="draft.form.name"
                maxlength="40"
                autocomplete="off"
                :aria-invalid="!!refusal?.fields.name"
                :aria-describedby="refusal?.fields.name && 'item-name-error'"
              />
              <FieldError v-if="refusal?.fields.name" id="item-name-error">{{ refusal.fields.name }}</FieldError>
            </Field>
            <template v-if="draft.kind === 'product'">
              <Field>
                <FieldLabel for="item-price">Prezzo in euro</FieldLabel>
                <Input
                  id="item-price"
                  v-model="draft.form.price"
                  inputmode="decimal"
                  placeholder="3,50"
                  autocomplete="off"
                  :aria-invalid="!!refusal?.fields.price"
                  :aria-describedby="refusal?.fields.price && 'item-price-error'"
                />
                <FieldError v-if="refusal?.fields.price" id="item-price-error">{{ refusal.fields.price }}</FieldError>
              </Field>
              <Field>
                <FieldLabel for="item-category">Categoria</FieldLabel>
                <NativeSelect
                  id="item-category"
                  v-model="draft.form.categoryId"
                  :aria-invalid="!!refusal?.fields.category"
                  :aria-describedby="refusal?.fields.category && 'item-category-error'"
                >
                  <NativeSelectOption v-for="category in categories" :key="category.id" :value="category.id">
                    {{ category.name }}{{ category.active ? '' : ' (non attiva)' }}
                  </NativeSelectOption>
                </NativeSelect>
                <FieldError v-if="refusal?.fields.category" id="item-category-error">{{ refusal.fields.category }}</FieldError>
              </Field>
              <Field orientation="horizontal" class="min-h-12 compact:min-h-9">
                <FieldContent>
                  <FieldLabel for="item-limited">Scorta limitata</FieldLabel>
                  <FieldDescription id="item-limited-help">Se è spenta, si vende senza contare i pezzi.</FieldDescription>
                </FieldContent>
                <Switch id="item-limited" v-model="draft.form.limited" aria-describedby="item-limited-help" />
              </Field>
              <div v-if="draft.form.limited" class="grid items-start gap-4 sm:grid-cols-2">
                <Field>
                  <FieldLabel for="item-initial">Quantità iniziale</FieldLabel>
                  <Input
                    id="item-initial"
                    v-model="draft.form.initial"
                    inputmode="numeric"
                    placeholder="30"
                    autocomplete="off"
                    :aria-invalid="!!refusal?.fields.initial"
                    :aria-describedby="refusal?.fields.initial ? 'item-initial-error' : 'item-initial-help'"
                  />
                  <FieldError v-if="refusal?.fields.initial" id="item-initial-error">{{ refusal.fields.initial }}</FieldError>
                  <FieldDescription v-else id="item-initial-help">Tutti i pezzi di partenza, compresi quelli già venduti. I carichi dell'operatore si aggiungono da soli.</FieldDescription>
                </Field>
                <!-- On a phone right below what it is about: further down it would be out of sight. -->
                <p class="font-semibold empty:hidden compact:text-sm sm:order-last sm:col-span-2" role="status">{{ outcome }}</p>
                <Field>
                  <FieldLabel for="item-threshold">Soglia di avviso</FieldLabel>
                  <Input
                    id="item-threshold"
                    v-model="draft.form.threshold"
                    inputmode="numeric"
                    placeholder="5"
                    autocomplete="off"
                    :aria-invalid="!!refusal?.fields.threshold"
                    :aria-describedby="refusal?.fields.threshold ? 'item-threshold-error' : 'item-threshold-help'"
                  />
                  <FieldError v-if="refusal?.fields.threshold" id="item-threshold-error">{{ refusal.fields.threshold }}</FieldError>
                  <FieldDescription v-else id="item-threshold-help">La cassa è avvisata quando ne restano meno di così.</FieldDescription>
                </Field>
              </div>
            </template>
            <Field orientation="horizontal" class="min-h-12 compact:min-h-9">
              <FieldContent>
                <FieldLabel for="item-active">{{ draft.kind === 'category' ? 'Attiva' : 'Attivo' }}</FieldLabel>
                <FieldDescription id="item-active-help">
                  {{
                    draft.kind === 'category'
                      ? 'Se non è attiva, tutti i suoi prodotti non sono in vendita.'
                      : 'Se non è attivo, non è in vendita. Gli ordini già fatti non cambiano.'
                  }}
                </FieldDescription>
              </FieldContent>
              <Switch id="item-active" v-model="draft.form.active" aria-describedby="item-active-help" />
            </Field>
          </fieldset>
          <Alert v-if="refusal?.message" variant="destructive">
            <CircleAlert aria-hidden="true" />
            <AlertDescription>{{ refusal.message }}</AlertDescription>
          </Alert>
          <DialogFooter>
            <Button type="button" variant="outline" :aria-disabled="busy" @click="close">Annulla</Button>
            <!-- Not disabled while saving: it would lose the keyboard focus. -->
            <Button type="submit" :aria-disabled="busy">{{ busy ? 'Salvataggio…' : 'Salva' }}</Button>
          </DialogFooter>
        </FieldGroup>
      </form>
    </DialogContent>
  </Dialog>
</template>
