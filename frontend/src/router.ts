import { createRouter, type Router, type RouterHistory } from 'vue-router'
import type { Role, Session } from './session'
import AdminView from './views/AdminView.vue'
import CashierView from './views/CashierView.vue'
import LoginView from './views/LoginView.vue'
import OperatorView from './views/OperatorView.vue'

declare module 'vue-router' {
  interface RouteMeta {
    role?: Role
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
      // Never rendered: the guard sends every other path to the login page or to the user's area.
      { path: '/:path(.*)*', component: LoginView },
    ],
  })

  router.beforeEach(async (to) => {
    await session.ready()
    const user = session.user.value
    if (!user) return to.path === LOGIN || LOGIN
    return to.meta.role === user.role || HOME[user.role]
  })

  return router
}
