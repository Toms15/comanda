import { createApp } from 'vue'
import { createWebHistory } from 'vue-router'
import { createApi } from './api'
import App from './App.vue'
import { systemClock } from './clock'
import { syncInForeground } from './foreground'
import { apiKey, localStoreKey, sessionKey, syncKey } from './injection'
import { createLocalStore, openDatabase } from './local-store'
import { createAppRouter } from './router'
import { createSession } from './session'
import { createSync } from './sync'
import { oneTabAtATime } from './tab-lock'
import './style.css'

const api = createApi()
const session = createSession(api, localStorage)
const store = createLocalStore(openDatabase(), { role: () => session.user.value?.role, now: systemClock.now })
const sync = createSync({
  send: (body, signal) => api('POST', '/api/sync', body, signal),
  store,
  exclusive: oneTabAtATime,
  clock: systemClock,
})
void session.check()
syncInForeground(sync, session)
// Sent only to the other tabs.
window.addEventListener('storage', () => session.follow())

createApp(App)
  .provide(apiKey, api)
  .provide(sessionKey, session)
  .provide(localStoreKey, store)
  .provide(syncKey, sync)
  .use(createAppRouter(session, createWebHistory()))
  .mount('#app')
