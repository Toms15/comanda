import { Ban, CheckCheck, CircleCheck, CloudCheck, CookingPot, Inbox, PackageCheck, TriangleAlert, Upload } from '@lucide/vue'
import type { Delivery } from './delivery'
import type { Order } from './merge'
import type { Money, OrderStatus } from './operations'

/** `list` is the title of its orders, `name` the state of one of them, `action` what brings an order to the next one. */
export const STATUS_TEXT = {
  new: { list: 'Nuovi', name: 'Nuovo', action: 'Inizia', icon: Inbox },
  preparing: { list: 'In preparazione', name: 'In preparazione', action: 'È pronto', icon: CookingPot },
  // All of it: there are no partial deliveries.
  ready: { list: 'Pronti', name: 'Pronto', action: 'Consegna tutto', icon: PackageCheck },
  delivered: { list: 'Consegnati', name: 'Consegnato', action: null, icon: CircleCheck },
} as const satisfies Record<OrderStatus, object>

/** One order in a word: being cancelled counts more than how far its preparation had got. */
export const stateOf = ({ status, cancellation }: Pick<Order, 'status' | 'cancellation'>) => (cancellation ? { name: 'Annullato', icon: Ban } : STATUS_TEXT[status])

export const OUTCOME_TEXT: Record<Money, string> = { refunded: 'Soldi restituiti', kept: 'Soldi incassati' }

/** `advice` is what it means for who has to act. */
export const DELIVERY_TEXT = {
  queued: { name: 'In coda', short: null, advice: "È salvato qui, ma il server non l'ha ancora confermato. Parte da solo: lascia aperta l'app.", icon: Upload },
  refused: {
    name: 'Rifiutato dal server',
    short: 'Rifiutato',
    advice: "L'operatore non lo riceverà dal server: mostragli il QR. L'ordine resta salvato qui: non eliminare l'app.",
    icon: TriangleAlert,
  },
  server: { name: 'Sul server', short: null, advice: "L'operatore non l'ha ancora ricevuto.", icon: CloudCheck },
  received: { name: "Ricevuto dall'operatore", short: null, advice: null, icon: CheckCheck },
} as const satisfies Record<Delivery, object>
