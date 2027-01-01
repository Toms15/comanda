import { readonly, shallowRef, type Ref } from 'vue'
import type { Api, ApiResult } from './api'
import { explainClaims } from './claim-text'

const ROLES = ['cashier', 'operator', 'admin'] as const

export type Role = (typeof ROLES)[number]
export type User = { username: string; role: Role }

/** Somebody has operations on this device still to be sent. `username` is null if they were made before it was remembered. */
export type Claim = { role: Role; username: string | null; count: number }

/** Null if this user can work on this device, or else those it is waiting for. */
type Admit = (user: User) => Promise<Claim[] | null>

/** Where the device remembers its last user: `localStorage`, whose synchronous read lets the app open at once. */
export type UserStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

/** An Italian message telling the user what to do, or null when all went well. */
type Problem = string | null

export type Session = {
  /** The last user signed in on this device, until the server says the session is over. */
  user: Readonly<Ref<User | null>>
  /** Asks the server who is signed in. The app never waits for it. Answers only if that user cannot work on this device. */
  check: () => Promise<Problem>
  /** Another tab has signed in or out: this one follows it, because they share the session. */
  follow: () => void
  login: (username: string, password: string) => Promise<Problem>
  logout: () => Promise<Problem>
}

const STORAGE_KEY = 'comanda.user'
/** In Safari the local database can stop answering. */
const ADMIT_MS = 3000
const UNREACHABLE = 'Il server non risponde. Controlla la connessione e riprova.'

export function createSession(api: Api, storage: UserStorage, admit: Admit = async () => null): Session {
  const user = shallowRef(recall(storage))
  let changes = 0

  const setUser = (next: User | null) => {
    changes++
    user.value = next
    remember(storage, next)
  }

  /**
   * Never by the name that was typed, but by the one the server answers with. If the local data cannot be read there is no
   * telling, and nobody is kept out: nothing can be done with it anyway, and the check is made again when the app is opened.
   */
  const refuse = async (next: User): Promise<Problem> => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const limit = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), ADMIT_MS)))
    const claims = await Promise.race([admit(next), limit]).catch(() => null)
    clearTimeout(timer)
    return claims && explainClaims(claims, next)
  }
  /** If the server cannot be reached the session stays open there, and is closed the next time the app is opened. */
  const closeSession = () => api('POST', '/api/logout').catch(() => null)

  return {
    user: readonly(user),

    async check() {
      const changesBefore = changes
      const result = await api('GET', '/api/user').catch(() => null)
      // The user signed in or out in the meantime: this answer is about the previous session.
      if (changes !== changesBefore) return null
      if (result?.status === 200 && isUser(result.data)) {
        const next = result.data
        const problem = await refuse(next)
        if (changes !== changesBefore) return null
        // The same person with another role goes on working here: what they have done only has to wait to be sent.
        if (problem && user.value?.username === next.username) return problem
        if (!problem) setUser(next)
        else {
          setUser(null)
          await closeSession()
        }
        return problem
      }
      // Any other failure says nothing about the session. Only the user is forgotten, never other local data.
      if (result?.status === 401) setUser(null)
      return null
    },

    follow() {
      changes++
      user.value = recall(storage)
    },

    async login(username, password) {
      const result = await api('POST', '/api/login', { username, password }).catch(() => null)
      if (result?.status !== 200 || !isUser(result.data)) return explain(result)
      const problem = await refuse(result.data)
      if (problem) {
        await closeSession()
        return problem
      }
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
