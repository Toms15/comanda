import { onScopeDispose, ref, watch, type Ref } from 'vue'

/**
 * True for a while whenever a window opens or has something new to say: a finger may still be tapping on what was there
 * before, so its buttons have to wait. Also if it is there from the start. `content` must change identity to count as new.
 */
export function useSettling(open: () => boolean, content: () => unknown = open, ms = 500): Readonly<Ref<boolean>> {
  const settling = ref(false)
  let timer: ReturnType<typeof setTimeout> | undefined
  watch([open, content], ([isOpen]) => {
    clearTimeout(timer)
    settling.value = isOpen
    if (isOpen) timer = setTimeout(() => (settling.value = false), ms)
  }, { immediate: true })
  onScopeDispose(() => clearTimeout(timer))
  return settling
}
