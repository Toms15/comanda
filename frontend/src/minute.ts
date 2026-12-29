import { onScopeDispose, readonly, ref, type Ref } from 'vue'

const EVERY = 15_000

/** The time now, for what is shown in minutes. It stops while the app is not visible, to spare the battery. */
export function useMinute(): Readonly<Ref<number>> {
  const now = ref(Date.now())
  let timer: ReturnType<typeof setInterval> | undefined
  const update = () => {
    clearInterval(timer)
    if (document.hidden) return
    now.value = Date.now()
    timer = setInterval(() => (now.value = Date.now()), EVERY)
  }
  update()
  document.addEventListener('visibilitychange', update)
  onScopeDispose(() => {
    clearInterval(timer)
    document.removeEventListener('visibilitychange', update)
  })
  return readonly(now)
}
