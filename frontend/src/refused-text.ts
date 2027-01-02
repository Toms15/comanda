import type { RefusedOperation } from './local-store'
import type { Operation, Queued } from './operations'

const STATUS = { new: 'Nuovo', preparing: 'In preparazione', ready: 'Pronto', delivered: 'Consegnato' }
const PRODUCT_STATUS = { available: 'Disponibile', reworking: 'In rifacimento', sold_out: 'Esaurito' }

const pieces = (quantity: number) => `${quantity > 0 ? '+' : '−'}${Math.abs(quantity)}`

/** What was done, in the words of who did it. */
export function describeRefused({ operation, order, product = 'un prodotto' }: Pick<RefusedOperation, 'operation' | 'order' | 'product'>): string {
  const whose = order ? `n. ${order.number}, ${order.customer}` : 'sconosciuto'
  return describe(operation, whose, product)
}

function describe({ type, data }: Operation, order: string, product: string): string {
  switch (type) {
    case 'evening.open':
      return 'Apertura della serata'
    case 'evening.close':
      return 'Chiusura della serata'
    case 'evening.reopen':
      return 'Riapertura della serata'
    case 'order.create':
      return `Ordine ${order}`
    case 'order.cancel':
      return `Annullamento dell'ordine ${order}`
    case 'order.resolve':
      return `${data.money === 'kept' ? 'Soldi incassati' : 'Soldi restituiti'}, ordine ${order}`
    case 'order.received':
      return `Ricezione dell'ordine ${order}`
    case 'order.status':
      return `«${STATUS[data.status]}», ordine ${order}`
    case 'stock.movement':
      return `${data.kind === 'load' ? 'Carico' : 'Correzione di un carico'} di ${product}: ${pieces(data.quantity)}`
    case 'stock.adjustment':
      return `Conteggio di ${product}: ${pieces(data.quantity)}`
    case 'product.status':
      return `${product}: «${PRODUCT_STATUS[data.status]}»`
  }
}

/** Why, in clear words. */
export function explainRefusal(reason: string, { via }: Pick<Queued, 'via'> = {}): string {
  if (reason === 'malformed') return "Il server non la riconosce: di solito ha una versione più vecchia dell'app."
  if (reason === 'role' && via) return "Il server ha una versione più vecchia dell'app: non accetta ancora ciò che si legge da un QR. Partirà da sola quando sarà aggiornato."
  if (reason === 'role') return 'Il server non la accetta da questo tipo di utente.'
  return `Il server non la accetta (motivo: ${reason}).`
}
