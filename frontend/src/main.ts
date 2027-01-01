import { createApp } from 'vue'
import { createWebHistory } from 'vue-router'
import { createApi } from './api'
import App from './App.vue'
import newOrderSound from './assets/new-order.wav?url&no-inline'
import { systemClock } from './clock'
import { syncInForeground } from './foreground'
import { apiKey, localStoreKey, screenLockKey, sessionKey, soundKey, syncKey } from './injection'
import { createLocalStore, openDatabase, type LocalStore } from './local-store'
import { keepOnDuty } from './on-duty'
import { createAppRouter } from './router'
import { deviceScreenLock } from './screen-lock'
import { createSession, type Session } from './session'
import { deviceSound } from './sound'
import { createSync } from './sync'
import { oneTabAtATime } from './tab-lock'
import './style.css'

const api = createApi()
const store: LocalStore = createLocalStore(openDatabase(), { user: () => session.user.value, now: systemClock.now })
const session: Session = createSession(api, localStorage, (user) => store.admit(user))
const sync = createSync({
  send: (body, signal) => api('POST', '/api/sync', body, signal),
  store,
  exclusive: oneTabAtATime,
  clock: systemClock,
})
void session.check()
syncInForeground(sync, session)
const sound = deviceSound(newOrderSound)
const screenLock = deviceScreenLock()
keepOnDuty(sound, screenLock, session)
// Sent only to the other tabs.
window.addEventListener('storage', () => session.follow())

createApp(App)
  .provide(apiKey, api)
  .provide(sessionKey, session)
  .provide(localStoreKey, store)
  .provide(syncKey, sync)
  .provide(soundKey, sound)
  .provide(screenLockKey, screenLock)
  .use(createAppRouter(session, createWebHistory()))
  .mount('#app')
