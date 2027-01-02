import { computed, ref, watch } from 'vue'
import { useLocalStore, useSync } from './injection'
import { useLive } from './live'
import { canWork } from './seat'

/**
 * Whether this device can work in the area that is open. `away`: another one does, or there is still something to receive. On a
 * device that has never received anything, also until the first answer: who works here may not be known yet. `seated` does not wait
 * for it, so that the buttons of the header do not go off and on again while the app starts.
 */
export function useSeat() {
  const store = useLocalStore()
  const sync = useSync()
  const seat = useLive(store.seat)
  const state = useLive(store.syncState)
  const asking = computed(() => seat.value === null && state.value?.syncedAt === null && sync.status.value === 'waiting')
  const seated = computed(() => canWork(seat.value))
  /** Changes whenever this device starts or stops working. Not with the first answer: nothing could be tapped until then. */
  const turn = ref(0)
  watch(seated, () => turn.value++)
  return { seat, seated, away: computed(() => asking.value || !seated.value), turn }
}
