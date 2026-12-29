import { onScopeDispose, readonly, ref, watch, type Ref } from 'vue'
import type { Order } from './merge'

/** Behind the buttons at the bottom of a small screen, nothing can be read. */
const COVERED = 90

/** The new orders that have arrived while the app is open and have not been on the screen yet. `drawn` changes whenever the lists do. */
export function useUnseen(orders: Readonly<Ref<Order[] | undefined>>, cardOf: (id: string) => HTMLElement | null, drawn: () => unknown) {
  const unseen = ref<ReadonlySet<string>>(new Set())
  /** Not known yet whether they are on the screen, or known not to be. */
  const waiting = new Set<string>()
  /** Empty also on a device that is receiving everything for the first time: there, nothing is newer than the rest. */
  let known = new Set<string>()

  const observer = new IntersectionObserver(
    (entries) => {
      const next = new Set(unseen.value)
      for (const { target, isIntersecting } of entries) {
        const id = [...waiting].find((candidate) => cardOf(candidate) === target)
        // It has been redrawn in the meantime, or has already been seen.
        if (!id) continue
        if (!isIntersecting) next.add(id)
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
      for (const { id } of known.size > 0 ? list.filter(({ id, status }) => status === 'new' && !known.has(id)) : []) waiting.add(id)
      known = new Set(list.map(({ id }) => id))
      if (waiting.size === 0) return
      const still = new Set(list.filter(({ status }) => status === 'new').map(({ id }) => id))
      const next = new Set(unseen.value)
      for (const id of waiting) {
        const card = cardOf(id)
        if (!still.has(id)) {
          // Moved by another device: there is nothing left to see.
          waiting.delete(id)
          next.delete(id)
        } else if (card) observer.observe(card)
        else next.add(id)
      }
      unseen.value = next
    },
    { flush: 'post', immediate: true },
  )
  onScopeDispose(() => observer.disconnect())
  return readonly(unseen)
}
