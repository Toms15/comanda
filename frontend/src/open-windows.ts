import { computed, onScopeDispose, shallowReactive, watch } from 'vue'

const open = shallowReactive(new Set<symbol>())

/**
 * Whether a window covers the page: nothing behind it has been seen. Every window says so by itself, in `DialogContent`, so
 * that a new one cannot be forgotten.
 */
export const isCovered = computed(() => open.size > 0)

/** For the component of a window: covers the page while `isOpen`. */
export function useCovering(isOpen: () => boolean) {
  const mine = Symbol('window')
  watch(isOpen, (now) => void (now ? open.add(mine) : open.delete(mine)), { immediate: true })
  onScopeDispose(() => open.delete(mine))
}
