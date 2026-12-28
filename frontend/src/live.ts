import { liveQuery, type Subscription } from 'dexie'
import { onScopeDispose, shallowRef, type Ref } from 'vue'

/** The result of a read of the local database, kept up to date with every change, from other tabs too. Undefined until read. */
export function useLive<T>(read: () => Promise<T>, retryMs = 3000): Readonly<Ref<T | undefined>> {
  const value = shallowRef<T>()
  let subscription: Subscription
  let retry: ReturnType<typeof setTimeout> | undefined
  let closed = false

  const retryLater = (error: unknown) => {
    // The screen is gone: nobody would stop a new read.
    if (closed) return
    // The query was only replaced by a newer one.
    if (error instanceof Error && error.name === 'AbortError') return
    console.error('Local data not available', error)
    // After a failure nothing says when to read again: the database may be opened later.
    clearTimeout(retry)
    retry = setTimeout(() => {
      subscription.unsubscribe()
      subscribe()
    }, retryMs)
  }

  const subscribe = () => {
    subscription = liveQuery(() => {
      const reading = read()
      // Here and not in the subscriber, which Dexie does not tell when the database is closed or did not open.
      reading.catch(retryLater)
      return reading
    }).subscribe({ next: (result) => (value.value = result), error: () => {} })
  }
  subscribe()
  onScopeDispose(() => {
    closed = true
    clearTimeout(retry)
    subscription.unsubscribe()
  })
  return value
}
