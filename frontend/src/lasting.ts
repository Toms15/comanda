import { onScopeDispose, ref, watch, type Ref } from 'vue'

/** True once something has been true for a while: what lasts an instant would only flash. */
export function useLasting(now: () => boolean, ms: number): Readonly<Ref<boolean>> {
  const lasting = ref(false)
  let timer: ReturnType<typeof setTimeout> | undefined
  watch(
    now,
    (is) => {
      clearTimeout(timer)
      lasting.value = false
      if (is) timer = setTimeout(() => (lasting.value = true), ms)
    },
    { immediate: true },
  )
  onScopeDispose(() => clearTimeout(timer))
  return lasting
}
