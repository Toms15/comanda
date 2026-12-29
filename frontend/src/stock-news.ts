import { onScopeDispose, readonly, ref, watch } from 'vue'
import { useLocalStore } from './injection'
import { useLive } from './live'

/** Long enough to be noticed between one customer and the next. */
const FRESH_MS = 10_000

/** The latest thing the operator has said about the products. `fresh` for a while after it has arrived on this screen. */
export function useStockNews() {
  const news = useLive(useLocalStore().stockNews)
  const fresh = ref(false)
  let timer: ReturnType<typeof setTimeout> | undefined
  watch(news, (latest, before) => {
    // What was already there when the screen was opened is not new.
    if (before === undefined || !latest || latest.id === before?.id) return
    clearTimeout(timer)
    fresh.value = true
    timer = setTimeout(() => (fresh.value = false), FRESH_MS)
  })
  onScopeDispose(() => clearTimeout(timer))
  return { news, fresh: readonly(fresh) }
}
