import { readonly, shallowRef, type Ref } from 'vue'
import type { Api, ApiResult } from './api'

export type Role = 'cashier' | 'operator' | 'admin'
export type User = { username: string; role: Role }

/** An Italian message telling the user what to do, or null when all went well. */
type Problem = string | null

export type Session = {
  user: Readonly<Ref<User | null>>
  /** Asks the server who is signed in, once per app start. */
  ready: () => Promise<void>
  login: (username: string, password: string) => Promise<Problem>
  logout: () => Promise<Problem>
}

const UNREACHABLE = 'Il server non risponde. Controlla la connessione e riprova.'

export function createSession(api: Api): Session {
  const user = shallowRef<User | null>(null)
  let loading: Promise<void> | undefined

  const load = async () => {
    const result = await api('GET', '/api/user').catch(() => null)
    if (result?.status === 200) user.value = result.data as User
  }

  return {
    user: readonly(user),
    ready: () => (loading ??= load()),

    async login(username, password) {
      const result = await api('POST', '/api/login', { username, password }).catch(() => null)
      if (result?.status !== 200) return explain(result)
      user.value = result.data as User
      return null
    },

    async logout() {
      const result = await api('POST', '/api/logout').catch(() => null)
      // 401: the session had already expired, so the user is signed out anyway.
      if (result?.status !== 204 && result?.status !== 401) return explain(result)
      user.value = null
      return null
    },
  }
}

function explain(result: ApiResult | null): string {
  if (!result) return UNREACHABLE
  if (result.status === 422) return 'Nome utente o password non corretti. Controlla e riprova.'
  if (result.status === 429) return `Troppi tentativi. Riprova tra ${result.retryAfter ?? 60} secondi.`
  return 'Il server ha avuto un problema. Riprova tra poco.'
}
