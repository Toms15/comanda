import { shallowRef } from 'vue'
import type { Attempt, CategoryForm, CategoryOriginal, ProductForm, ProductOriginal } from './price-list'

/** An open form of the price list. `original` is null for a new item. */
export type Draft = { attempt: Attempt } & (
  | { kind: 'category'; original: CategoryOriginal | null; form: CategoryForm }
  | { kind: 'product'; original: ProductOriginal | null; form: ProductForm }
)

/** Outside the components: when the session expires the admin goes through the login page and finds the form again. */
export const openDraft = shallowRef<Draft | null>(null)
