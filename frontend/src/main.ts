import { createApp } from 'vue'
import { createWebHistory } from 'vue-router'
import { createApi } from './api'
import App from './App.vue'
import { sessionKey } from './injection'
import { createAppRouter } from './router'
import { createSession } from './session'
import './style.css'

const session = createSession(createApi(), localStorage)
void session.check()

createApp(App).provide(sessionKey, session).use(createAppRouter(session, createWebHistory())).mount('#app')
