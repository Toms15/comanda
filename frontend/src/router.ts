import { watch } from 'vue'
import { createRouter, START_LOCATION, type Router, type RouterHistory } from 'vue-router'
import type { Role, Session } from './session'
import CashierView from './views/CashierView.vue'
import LoginView from './views/LoginView.vue'
import OperatorView from './views/OperatorView.vue'
import PageUnavailable from './views/PageUnavailable.vue'

declare module 'vue-router' {
  interface RouteMeta {
    role?: Role
    /** Open to everyone, signed in or not. */
    public?: boolean
  }
}

const LOGIN = '/accesso'
const QR_TRIAL = '/prova-qr'
const HOME: Record<Role, string> = { cashier: '/cassa', operator: '/operatore', admin: '/admin' }

export function createAppRouter(session: Session, history: RouterHistory): Router {
  /**
   * After an update from another tab, this page asks for files that no longer exist: reopening the app at the same
   * address loads the new ones. If the app has just opened there, reopening would not help, and could go on forever.
   */
  const recover = (path: string) => {
    const justOpened = router.currentRoute.value === START_LOCATION
    // Without the service worker the app might not even reopen.
    if (justOpened || !navigator.serviceWorker?.controller) return PageUnavailable
    location.assign(path)
    return new Promise<never>(() => {})
  }

  const router = createRouter({
    history,
    routes: [
      { path: LOGIN, component: LoginView },
      { path: HOME.cashier, component: CashierView, meta: { role: 'cashier' } },
      { path: HOME.operator, component: OperatorView, meta: { role: 'operator' } },
      // Loaded on demand: cashier and operator never use the price list.
      { path: HOME.admin, component: () => import('./views/AdminView.vue').catch(() => recover(HOME.admin)), meta: { role: 'admin' } },
      // Loaded on demand: the QR reader is large.
      { path: QR_TRIAL, component: () => import('./views/QrTrialView.vue').catch(() => recover(QR_TRIAL)), meta: { public: true } },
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
