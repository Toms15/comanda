import { inject, type InjectionKey } from 'vue'
import type { Api } from './api'
import type { Session } from './session'

export const apiKey: InjectionKey<Api> = Symbol('api')
export const sessionKey: InjectionKey<Session> = Symbol('session')

export function useApi(): Api {
  const api = inject(apiKey)
  if (!api) throw new Error('API not provided')
  return api
}

export function useSession(): Session {
  const session = inject(sessionKey)
  if (!session) throw new Error('Session not provided')
  return session
}
