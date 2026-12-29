import { CircleCheck, CookingPot, Inbox, PackageCheck } from '@lucide/vue'
import type { OrderStatus } from './operations'

/** `list` is the title of its orders, `name` the state of one of them, `action` what brings an order to the next one. */
export const STATUS_TEXT = {
  new: { list: 'Nuovi', name: 'Nuovo', action: 'Inizia', icon: Inbox },
  preparing: { list: 'In preparazione', name: 'In preparazione', action: 'È pronto', icon: CookingPot },
  // All of it: there are no partial deliveries.
  ready: { list: 'Pronti', name: 'Pronto', action: 'Consegna tutto', icon: PackageCheck },
  delivered: { list: 'Consegnati', name: 'Consegnato', action: null, icon: CircleCheck },
} as const satisfies Record<OrderStatus, object>
