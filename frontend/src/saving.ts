import { onScopeDispose, readonly, ref } from 'vue'

const SLOW_MS = 4000

/** What a window says while it saves. `slow`: nobody knows yet whether it is saved, so the window stays blocked. */
export function useSaving() {
  const busy = ref(false)
  const slow = ref(false)
  const failed = ref(false)
  let timer: ReturnType<typeof setTimeout> | undefined

  /** Undefined if it is not saved, also because something else still is being. */
  async function save<T>(change: () => Promise<T>): Promise<T | undefined> {
    if (busy.value) return undefined
    busy.value = true
    failed.value = false
    timer = setTimeout(() => (slow.value = true), SLOW_MS)
    try {
      return await change()
    } catch (error) {
      console.error('Not saved', error)
      failed.value = true
      return undefined
    } finally {
      clearTimeout(timer)
      slow.value = false
      busy.value = false
    }
  }
  onScopeDispose(() => clearTimeout(timer))
  return { busy: readonly(busy), slow: readonly(slow), failed, save }
}
