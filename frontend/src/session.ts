import { readonly, shallowRef, type Ref } from 'vue'
import type { Api, ApiResult } from './api'

const ROLES = ['cashier', 'operator', 'admin'] as const

export type Role = (typeof ROLES)[number]
export type User = { username: string; role: Role }

/** Where the device remembers its last user: `localStorage`, whose synchronous read lets the app open at once. */
export type UserStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

/** An Italian message telling the user what to do, or null when all went well. */
type Problem = string | null

export type Session = {
  /** The last user signed in on this device, until the server says the session is over. */
  user: Readonly<Ref<User | null>>
  /** Asks the server who is signed in. The app never waits for it. */
  check: () => Promise<void>
  /** Another tab has signed in or out: this one follows it, because they share the session. */
  follow: () => void
  login: (username: string, password: string) => Promise<Problem>
  logout: () => Promise<Problem>
}

const STORAGE_KEY = 'comanda.user'
const UNREACHABLE = 'Il server non risponde. Controlla la connessione e riprova.'

export function createSession(api: Api, storage: UserStorage): Session {
  const user = shallowRef(recall(storage))
  let changes = 0

  const setUser = (next: User | null) => {
    changes++
    user.value = next
    remember(storage, next)
  }

  return {
    user: readonly(user),

    async check() {
      const changesBefore = changes
      const result = await api('GET', '/api/user').catch(() => null)
      // The user signed in or out in the meantime: this answer is about the previous session.
      if (changes !== changesBefore) return
      if (result?.status === 200 && isUser(result.data)) setUser(result.data)
      // Any other failure says nothing about the session. Only the user is forgotten, never other local data.
      if (result?.status === 401) setUser(null)
    },

    follow() {
      changes++
      user.value = recall(storage)
    },

    async login(username, password) {
      const result = await api('POST', '/api/login', { username, password }).catch(() => null)
      if (result?.status !== 200 || !isUser(result.data)) return explain(result)
      setUser(result.data)
      return null
    },

    async logout() {
      const result = await api('POST', '/api/logout').catch(() => null)
      // 401: the session had already expired, so the user is signed out anyway.
      if (result?.status !== 204 && result?.status !== 401) return explain(result)
      setUser(null)
      return null
    },
  }
}

function recall(storage: UserStorage): User | null {
  try {
    const saved: unknown = JSON.parse(storage.getItem(STORAGE_KEY) ?? 'null')
    return isUser(saved) ? saved : null
  } catch {
    return null
  }
}

function remember(storage: UserStorage, user: User | null) {
  try {
    if (user) storage.setItem(STORAGE_KEY, JSON.stringify(user))
    else storage.removeItem(STORAGE_KEY)
  } catch {
    // Storage is full or denied: the app still works until it is closed.
  }
}

function isUser(data: unknown): data is User {
  if (typeof data !== 'object' || data === null) return false
  const { username, role } = data as Partial<User>
  return typeof username === 'string' && ROLES.some((known) => known === role)
}

function explain(result: ApiResult | null): string {
  if (!result) return UNREACHABLE
  if (result.status === 422) return 'Nome utente o password non corretti. Controlla e riprova.'
  if (result.status === 429) return `Troppi tentativi. Riprova tra ${result.retryAfter ?? 60} secondi.`
  if (result.status === 403) return "Da questo indirizzo non si può accedere. Apri l'app dal suo indirizzo ufficiale."
  return 'Il server ha avuto un problema. Riprova tra poco.'
}
