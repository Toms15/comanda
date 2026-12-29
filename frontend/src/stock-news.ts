import { onScopeDispose, readonly, ref, shallowRef, watch } from 'vue'
import { useLocalStore } from './injection'
import { useLive } from './live'
import type { StockNews } from './stock'

/** Long enough to be noticed between one customer and the next. */
const FRESH_MS = 10_000

/**
 * What the operator has said about the products. `fresh` for a while after the cashier can see it, which is when it counts as
 * seen: `inSight` tells whether something else has taken its place on the screen. What arrives meanwhile is added.
 */
export function useStockNews(inSight: () => boolean) {
  const store = useLocalStore()
  const batch = useLive(store.stockNews)
  const items = shallowRef<StockNews[]>([])
  const at = ref(0)
  const fresh = ref(false)
  const awake = ref(!document.hidden)
  const update = () => (awake.value = !document.hidden)
  document.addEventListener('visibilitychange', update)

  let timer: ReturnType<typeof setTimeout> | undefined
  watch(
    [batch, () => inSight() && awake.value],
    ([latest, visible]) => {
      clearTimeout(timer)
      if (latest && visible && !latest.seen) {
        const known = new Set(fresh.value ? items.value.map(({ id }) => id) : [])
        items.value = [...(fresh.value ? items.value : []), ...latest.items.filter(({ id }) => !known.has(id))]
        at.value = latest.at
        fresh.value = true
        store.seeNews(latest.items.at(-1)!.id).catch((error: unknown) => console.error('News not marked as seen', error))
      } else if (latest?.seen && !fresh.value && items.value.at(-1)?.id !== latest.items.at(-1)!.id) {
        // Seen before this screen was opened, or in another tab.
        items.value = latest.items
        at.value = latest.at
      }
      if (fresh.value && visible) timer = setTimeout(() => (fresh.value = false), FRESH_MS)
    },
    { immediate: true },
  )
  onScopeDispose(() => {
    clearTimeout(timer)
    document.removeEventListener('visibilitychange', update)
  })
  return { items, at: readonly(at), fresh: readonly(fresh) }
}
