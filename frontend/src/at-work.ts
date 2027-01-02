import { computed, ref, watch } from 'vue'
import { useLocalStore, useSync } from './injection'
import { useLive } from './live'
import { canWork } from './seat'

/**
 * Whether this device can work in the area that is open. `away`: another one does, or there is still something to receive. On a
 * device that has never received anything, also until the first answer: who works here may not be known yet. `lost`: the seat belongs to
 * another device, or has just been taken from it. Not while the app starts, or the buttons of the header would go off and on again.
 */
export function useSeat() {
  const store = useLocalStore()
  const sync = useSync()
  const seat = useLive(store.seat)
  const state = useLive(store.syncState)
  const asking = computed(() => seat.value === null && state.value?.syncedAt === null && sync.status.value === 'waiting')
  const seated = computed(() => canWork(seat.value))
  /** Changes whenever this device starts or stops working. Not with its first data: nothing could be tapped until then. */
  const turn = ref(0)
  const lost = ref(false)
  watch(() => seat.value?.state, (state) => {
    const other = state === 'standby' || state === 'replaced'
    if (other || (lost.value && state === 'active')) turn.value++
    if (state !== 'receiving') lost.value = other
  })
  return { seat, lost, away: computed(() => asking.value || !seated.value), turn }
}
