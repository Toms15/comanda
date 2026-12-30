import type { Delivery } from './delivery'
import type { Order } from './merge'
import type { Money } from './operations'
import type { OperatorContact } from './operator-contact'
import type { SyncStatus } from './sync'

/** Its products have been handed over, and the cashier, who did not know, has not said yet what became of the money. */
export const isToVerify = ({ cancellation, status }: Pick<Order, 'cancellation' | 'status'>) =>
  cancellation !== null && status === 'delivered' && cancellation.money === null

/** `why` goes on from «Proposta:». */
export type Advice = { restock: boolean; why: string }

/**
 * Whether to put the products back in stock. Only if the cashier knows that nobody has started: the operator has the order, is
 * syncing now, and says that it is new. In every other case the pieces may already have been used.
 */
export function adviseRestock({ status, delivery }: Pick<Order, 'status'> & { delivery: Delivery }, sync: SyncStatus, operator: OperatorContact): Advice {
  const no = (why: string) => ({ restock: false, why: `no, ${why}` })
  if (status === 'preparing') return no("l'operatore lo sta già preparando.")
  if (status === 'ready') return no('è già pronto.')
  if (status === 'delivered') return no('è già stato consegnato.')
  if (sync !== 'online') return no(`senza ${sync === 'offline' ? 'rete' : 'sincronizzazione'} non si sa se l'operatore ha già iniziato.`)
  if (operator.state !== 'here') return no("l'operatore non è collegato e può aver già iniziato.")
  if (delivery !== 'received') return no("l'operatore non ha ancora confermato di averlo ricevuto.")
  return { restock: true, why: "sì, l'operatore non ha ancora iniziato a prepararlo." }
}

/** What the cashier has decided. `money` is there only if the order was known to have been delivered. */
export type CancelChoice = { restock: boolean; reason: string; money: Money | null }
