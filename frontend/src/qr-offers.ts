import { computed, onScopeDispose, shallowRef, watch, type Ref } from 'vue'
import type { Contact } from './contact'
import type { TrackedOrder } from './delivery'
import { isOpen } from './open-orders'
import { createPassing } from './passing'
import type { SyncStatus } from './sync'

/** The operator's device asks for news every 3 seconds: after this long, something is wrong. */
const PATIENCE_MS = 15_000

type Options = {
  orders: Readonly<Ref<TrackedOrder[] | undefined>>
  status: Readonly<Ref<SyncStatus>>
  operator: Readonly<Ref<Contact>>
  /** These cancellations have got to the operator through the server. */
  pass: (orderIds: string[]) => void
}

/**
 * Whether the operator has still to be told of the cancellation. Nobody says that they have received it: it goes by when they last asked
 * the server for news. Once the order is delivered there is nothing left to stop.
 */
const isCancelToPass = ({ cancellation, cancelToPass, status }: TrackedOrder) => cancellation !== null && cancelToPass && status !== 'delivered'

/**
 * What the operator does not have, and will not have soon: to be passed on with a QR. First the cancellations, because somebody may be
 * preparing those orders, also if they were never received: they may have been told aloud. Then the open orders. An order is never both.
 * `waiting` is all of them, each group from the oldest, `toShow` only those whose QR has not been shown yet. `show` opens the window with the QR.
 */
export type QrOffers = { waiting: Readonly<Ref<TrackedOrder[]>>; toShow: Readonly<Ref<TrackedOrder[]>>; show: (orderId: string) => void }

/**
 * At once if the sync fails, the operator is known to be away or the server has refused the order, and otherwise after a while.
 * Once offered an order stays so until the operator has it: with a network that comes and goes nothing flashes. The time runs from
 * when this screen has first seen it waiting, and not by any clock, which may be wrong or be changed.
 */
export function useQrOffers({ orders, status, operator, pass }: Options): Pick<QrOffers, 'waiting' | 'toShow'> {
  const since = new Map<string, number>()
  const offered = shallowRef<ReadonlySet<string>>(new Set())
  let timer: ReturnType<typeof setTimeout> | undefined

  const isCut = computed(() => {
    if (status.value === 'online') return operator.value.state === 'away' || operator.value.state === 'never'
    // Not known yet: it is starting, or has just come back to the foreground.
    return status.value !== 'waiting'
  })
  const missing = computed(() => {
    const all = orders.value ?? []
    return [...all.filter(isCancelToPass), ...all.filter((order) => isOpen(order) && order.delivery !== 'received')]
  })

  const follow = createPassing()
  // Each answer of the server brings another contact, even when nothing has changed.
  watch(operator, (contact) => {
    if (contact.state === 'unknown' || contact.state === 'never') return
    const passed = follow(missing.value.flatMap(({ id, cancelDelivery }) => (cancelDelivery === 'server' ? id : [])), contact.ago)
    if (passed.length > 0) pass(passed)
  })

  const update = () => {
    clearTimeout(timer)
    const now = performance.now()
    const ids = new Set(missing.value.map(({ id }) => id))
    for (const id of since.keys()) if (!ids.has(id)) since.delete(id)
    for (const id of ids) if (!since.has(id)) since.set(id, now)
    const left = (id: string) => since.get(id)! + PATIENCE_MS - now
    const next = missing.value.filter(({ id, delivery, cancelDelivery }) => offered.value.has(id) || isCut.value || (cancelDelivery ?? delivery) === 'refused' || left(id) <= 0).map(({ id }) => id)
    offered.value = new Set(next)
    const others = [...ids].filter((id) => !offered.value.has(id)).map(left)
    if (others.length > 0) timer = setTimeout(update, Math.max(1, Math.ceil(Math.min(...others))))
  }
  // Before the screen is drawn, so an order never appears in one way and then in another.
  watch([missing, isCut], update, { immediate: true })
  onScopeDispose(() => clearTimeout(timer))

  const waiting = computed(() => missing.value.filter(({ id }) => offered.value.has(id)))
  return { waiting, toShow: computed(() => waiting.value.filter(({ qrShown }) => !qrShown)) }
}
