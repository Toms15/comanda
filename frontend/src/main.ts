import { createApp } from 'vue'
import { createWebHistory } from 'vue-router'
import { createApi } from './api'
import App from './App.vue'
import { apiKey, sessionKey } from './injection'
import { createAppRouter } from './router'
import { createSession } from './session'
import './style.css'

const api = createApi()
const session = createSession(api, localStorage)
void session.check()

createApp(App)
  .provide(apiKey, api)
  .provide(sessionKey, session)
  .use(createAppRouter(session, createWebHistory()))
  .mount('#app')
