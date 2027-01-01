import { computed, onScopeDispose, readonly, ref, shallowRef, watch, type Ref } from 'vue'
import type { Order } from './merge'

/** Long enough to be noticed by who has their back turned. */
const SHOWN_MS = 10_000
/** How long a window without the sound leaves the order to another one that has it. */
const GIVE_WAY_MS = 500

type Options = {
  orders: Readonly<Ref<Order[] | undefined>>
  visible: Readonly<Ref<boolean>>
  tell: () => Promise<string[]>
  play: () => Promise<boolean>
  /** Whether this window can be heard. */
  inService: () => boolean
}

/**
 * Signals the orders that have just arrived, once: with the sound, and on the screen for a while. `turn` changes at each
 * signal. Those that arrive together, or while the last ones are still shown, are shown together.
 */
export function useNewOrders({ orders, visible, tell, play, inService }: Options) {
  const shown = shallowRef<ReadonlySet<string>>(new Set())
  const turn = ref(0)
  /** Until the database says the same, or if it cannot. */
  const told = new Set<string>()
  let closed = false

  const signal = async (ids: string[]) => {
    for (const id of ids) told.add(id)
    if (!inService()) {
      await new Promise((resolve) => setTimeout(resolve, GIVE_WAY_MS))
      if (closed) return
      if (!visible.value) {
        // For when it is back.
        for (const id of ids) told.delete(id)
        return
      }
    }
    const mine = await tell().catch((error: unknown) => {
      console.error('New orders not marked as signalled', error)
      return ids
    })
    // Another tab has been faster.
    if (mine.length === 0) return
    for (const id of mine) told.add(id)
    shown.value = new Set([...shown.value, ...mine])
    turn.value++
    void play()
  }
  watch(
    [orders, visible],
    ([list, now]) => {
      if (!now) return
      const ids = (list ?? []).filter(({ id, arrival }) => arrival === 'untold' && !told.has(id)).map(({ id }) => id)
      if (ids.length > 0) void signal(ids)
    },
    { immediate: true },
  )

  let timer: ReturnType<typeof setTimeout> | undefined
  // While the app is hidden nobody sees them: the time starts again.
  watch([turn, visible], ([, now]) => {
    clearTimeout(timer)
    if (now && shown.value.size > 0) timer = setTimeout(() => (shown.value = new Set()), SHOWN_MS)
  })
  onScopeDispose(() => {
    closed = true
    clearTimeout(timer)
  })

  return {
    /** Without those cancelled, or begun, in the meantime. */
    shown: computed(() => (orders.value ?? []).filter(({ id, status, cancellation }) => shown.value.has(id) && status === 'new' && !cancellation)),
    turn: readonly(turn),
  }
}
