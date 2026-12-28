import { watch } from 'vue'
import { createRouter, type Router, type RouterHistory } from 'vue-router'
import type { Role, Session } from './session'
import AdminView from './views/AdminView.vue'
import CashierView from './views/CashierView.vue'
import LoginView from './views/LoginView.vue'
import OperatorView from './views/OperatorView.vue'

declare module 'vue-router' {
  interface RouteMeta {
    role?: Role
    /** Open to everyone, signed in or not. */
    public?: boolean
  }
}

const LOGIN = '/accesso'
const HOME: Record<Role, string> = { cashier: '/cassa', operator: '/operatore', admin: '/admin' }

export function createAppRouter(session: Session, history: RouterHistory): Router {
  const router = createRouter({
    history,
    routes: [
      { path: LOGIN, component: LoginView },
      { path: HOME.cashier, component: CashierView, meta: { role: 'cashier' } },
      { path: HOME.operator, component: OperatorView, meta: { role: 'operator' } },
      { path: HOME.admin, component: AdminView, meta: { role: 'admin' } },
      // Loaded on demand: the QR reader is large.
      { path: '/prova-qr', component: () => import('./views/QrTrialView.vue'), meta: { public: true } },
      // Never rendered: the guard sends every other path to the login page or to the user's area.
      { path: '/:path(.*)*', component: LoginView },
    ],
  })

  router.beforeEach((to) => {
    if (to.meta.public) return true
    const user = session.user.value
    if (!user) return to.path === LOGIN || LOGIN
    return to.meta.role === user.role || HOME[user.role]
  })

  // Login, logout or an expired session: run the guard again on the current page.
  watch(
    () => session.user.value?.role,
    async () => {
      await router.isReady()
      await router.replace({ path: router.currentRoute.value.path, force: true })
    },
  )

  return router
}
