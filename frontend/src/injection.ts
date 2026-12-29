import { inject, type InjectionKey } from 'vue'
import type { Api } from './api'
import type { LocalStore } from './local-store'
import type { Session } from './session'
import type { Sync } from './sync'
import type { AppUpdate } from './update'

export const apiKey: InjectionKey<Api> = Symbol('api')
export const sessionKey: InjectionKey<Session> = Symbol('session')
export const localStoreKey: InjectionKey<LocalStore> = Symbol('local store')
export const syncKey: InjectionKey<Sync> = Symbol('sync')
export const updateKey: InjectionKey<AppUpdate> = Symbol('update')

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

export function useLocalStore(): LocalStore {
  const store = inject(localStoreKey)
  if (!store) throw new Error('Local store not provided')
  return store
}

export function useSync(): Sync {
  const sync = inject(syncKey)
  if (!sync) throw new Error('Sync not provided')
  return sync
}

export function useUpdate(): AppUpdate {
  const update = inject(updateKey)
  if (!update) throw new Error('Update not provided')
  return update
}
