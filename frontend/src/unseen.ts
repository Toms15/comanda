import { onScopeDispose, readonly, ref, watch, type Ref } from 'vue'
import type { Order } from './merge'

/** Behind the buttons at the bottom of a small screen, nothing can be read. */
const COVERED = 90

type Options = {
  /** Undefined until read. */
  orders: Readonly<Ref<Order[] | undefined>>
  cardOf: (id: string) => HTMLElement | null
  /** Changes whenever the lists do. */
  drawn: () => unknown
  /** False while this device receives everything for the first time, one page after the other: nothing is newer than the rest. */
  complete: Readonly<Ref<boolean | undefined>>
  /** All the orders of now, which `orders` may be about to show. */
  read: () => Promise<Order[]>
  /** While something hides the orders, none of them is seen. */
  covered: () => boolean
}

/** The new orders that have arrived while the app is open and have not been on the screen yet. */
export function useUnseen({ orders, cardOf, drawn, complete, read, covered }: Options) {
  const unseen = ref<ReadonlySet<string>>(new Set())
  /** Not known yet whether they are on the screen, or known not to be. */
  const waiting = new Set<string>()
  /** Null until everything has been received once. */
  let known: Set<string> | null = null
  watch(
    complete,
    async (now) => {
      if (now && !known) known = new Set((await read()).map(({ id }) => id))
    },
    { immediate: true },
  )

  const observer = new IntersectionObserver(
    (entries) => {
      const next = new Set(unseen.value)
      for (const { target, isIntersecting } of entries) {
        const id = [...waiting].find((candidate) => cardOf(candidate) === target)
        // It has been redrawn in the meantime, or has already been seen.
        if (!id) continue
        if (!isIntersecting || covered()) next.add(id)
        else {
          next.delete(id)
          waiting.delete(id)
          observer.unobserve(target)
        }
      }
      unseen.value = next
    },
    { rootMargin: `0px 0px -${COVERED}px 0px` },
  )

  watch(
    [orders, drawn],
    ([list]) => {
      if (!list) return
      for (const { id, status, cancellation } of known ? list : []) {
        // One that arrives already cancelled is no work: it has an alarm of its own.
        if (status === 'new' && !cancellation && !known!.has(id)) waiting.add(id)
        known!.add(id)
      }
      if (waiting.size === 0) return
      const still = new Set(list.filter(({ status, cancellation }) => status === 'new' && !cancellation).map(({ id }) => id))
      const next = new Set(unseen.value)
      for (const id of waiting) {
        const card = cardOf(id)
        if (!still.has(id)) {
          // Moved by another device, or cancelled: there is nothing left to see.
          waiting.delete(id)
          next.delete(id)
        } else if (card) observer.observe(card)
        else next.add(id)
      }
      unseen.value = next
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
  onScopeDispose(() => observer.disconnect())
  return readonly(unseen)
}
