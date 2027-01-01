import { onScopeDispose, readonly, ref, watch, type Ref } from 'vue'
import type { Order } from './merge'

/** Behind the buttons at the bottom of a small screen, nothing can be read. */
const COVERED = 90
/** Once on the screen, a new order is marked as such a little longer, to be found among the others. */
const MARKED_MS = 10_000

type Options = {
  /** Undefined until read. Which ones are new is up to the local store. */
  orders: Readonly<Ref<Order[] | undefined>>
  cardOf: (id: string) => HTMLElement | null
  /** Changes whenever the lists do. */
  drawn: () => unknown
  /** While something hides the orders, or the whole app, none of them is seen. */
  covered: () => boolean
  /** They are no longer new, not even after a restart. */
  see: (ids: string[]) => Promise<void>
}

/** The new orders that have not been on the screen yet, and those to be marked as new. */
export function useUnseen({ orders, cardOf, drawn, covered, see }: Options) {
  const unseen = ref<ReadonlySet<string>>(new Set())
  const marked = ref<ReadonlySet<string>>(new Set())
  /** Not known yet whether they are on the screen, or known not to be. */
  const waiting = new Set<string>()
  /** Until the database says the same, or if it cannot. */
  const seen = new Set<string>()
  const timers = new Map<string, ReturnType<typeof setTimeout>>()
  const mark = () => (marked.value = new Set([...waiting, ...timers.keys()]))

  const observer = new IntersectionObserver(
    (entries) => {
      const next = new Set(unseen.value)
      const now: string[] = []
      for (const { target, isIntersecting } of entries) {
        const id = [...waiting].find((candidate) => cardOf(candidate) === target)
        // It has been redrawn in the meantime, or has already been seen.
        if (!id) continue
        if (!isIntersecting || covered()) next.add(id)
        else {
          next.delete(id)
          waiting.delete(id)
          seen.add(id)
          now.push(id)
          timers.set(id, setTimeout(() => (timers.delete(id), mark()), MARKED_MS))
          observer.unobserve(target)
        }
      }
      unseen.value = next
      if (now.length === 0) return
      mark()
      see(now).catch((error: unknown) => console.error('New orders not marked as seen', error))
    },
    { rootMargin: `0px 0px -${COVERED}px 0px` },
  )

  watch(
    [orders, drawn],
    ([list]) => {
      if (!list) return
      // Signalled first: seen before, it would never be.
      const fresh = new Set(list.filter(({ id, arrival }) => arrival === 'told' && !seen.has(id)).map(({ id }) => id))
      for (const id of fresh) waiting.add(id)
      if (waiting.size === 0) return
      const next = new Set(unseen.value)
      for (const id of waiting) {
        const card = cardOf(id)
        if (!fresh.has(id)) {
          // Begun, cancelled, or seen in another tab: there is nothing left to see.
          waiting.delete(id)
          next.delete(id)
        } else if (card) observer.observe(card)
        else next.add(id)
      }
      unseen.value = next
      mark()
    },
    { flush: 'post', immediate: true },
  )
  // Observed again from the start, so it tells at once which ones are on the screen.
  watch(
    covered,
    (hidden) => {
      if (hidden) return
      for (const card of [...waiting].map(cardOf)) {
        if (!card) continue
        observer.unobserve(card)
        observer.observe(card)
      }
    },
    { flush: 'post' },
  )
  onScopeDispose(() => {
    observer.disconnect()
    for (const timer of timers.values()) clearTimeout(timer)
  })
  return { unseen: readonly(unseen), marked: readonly(marked) }
}
