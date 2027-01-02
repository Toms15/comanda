import { inject, type InjectionKey } from 'vue'
import type { Api } from './api'
import type { LocalStore } from './local-store'
import type { QrOffers } from './qr-offers'
import type { ScreenLock } from './screen-lock'
import type { Session } from './session'
import type { Sound } from './sound'
import type { Sync } from './sync'
import type { AppUpdate } from './update'

export const apiKey: InjectionKey<Api> = Symbol('api')
export const sessionKey: InjectionKey<Session> = Symbol('session')
export const localStoreKey: InjectionKey<LocalStore> = Symbol('local store')
export const syncKey: InjectionKey<Sync> = Symbol('sync')
export const updateKey: InjectionKey<AppUpdate> = Symbol('update')
export const soundKey: InjectionKey<Sound> = Symbol('sound')
export const screenLockKey: InjectionKey<ScreenLock> = Symbol('screen lock')
/** Only in the area of the cashier. */
export const qrOffersKey: InjectionKey<QrOffers> = Symbol('QR offers')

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

export function useSound(): Sound {
  const sound = inject(soundKey)
  if (!sound) throw new Error('Sound not provided')
  return sound
}

export function useScreenLock(): ScreenLock {
  const screenLock = inject(screenLockKey)
  if (!screenLock) throw new Error('Screen lock not provided')
  return screenLock
}

export function useOffers(): QrOffers {
  const offers = inject(qrOffersKey)
  if (!offers) throw new Error('QR offers not provided')
  return offers
}
