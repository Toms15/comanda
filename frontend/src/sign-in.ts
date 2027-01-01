import { ref } from 'vue'
import { worksOffline } from './foreground'
import { useSession, useSync } from './injection'

/** Goes to the login page only if the server confirms that the session is over, so nobody is locked out while offline. */
export function useSignIn() {
  const session = useSession()
  const sync = useSync()
  const checking = ref(false)
  /** Why this user cannot send what is here. */
  const problem = ref<string | null>(null)

  async function signIn() {
    checking.value = true
    problem.value = await session.check()
    checking.value = false
    if (worksOffline(session.user.value)) sync.start()
  }
  return { checking, problem, signIn }
}
