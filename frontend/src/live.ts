import { liveQuery } from 'dexie'
import { onScopeDispose, shallowRef, type Ref } from 'vue'

/** The result of a read of the local database, kept up to date with every change, from other tabs too. Undefined until read. */
export function useLive<T>(read: () => Promise<T>): Readonly<Ref<T | undefined>> {
  const value = shallowRef<T>()
  const subscription = liveQuery(read).subscribe({
    next: (result) => (value.value = result),
    error: (error: unknown) => console.error('Local data not available', error),
  })
  onScopeDispose(() => subscription.unsubscribe())
  return value
}
