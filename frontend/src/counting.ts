import type { Contact } from './contact'
import { MAX_COUNTED } from './operations'
import type { Awaited } from './seat'
import type { SyncStatus } from './sync'
import { atTime } from './sync-text'

// The count of the pieces there really are, once the evening is closed. What is registered is the difference with the stock
// known then, so whatever arrives later still adds up.

/** What a device of the operator knows before counting. `undelivered`: pieces of the open orders. */
export type Counting = { closed: boolean; undelivered: number; doubtful: boolean }

/** `open`: there is an evening open. `changed`: the stock is no longer the one on the screen. `same`: there is no difference. */
export type CountOutcome = 'saved' | 'same' | 'changed' | 'open'

export const isCounted = (pieces: number) => Number.isInteger(pieces) && pieces >= 0 && pieces <= MAX_COUNTED

/** Null when it is not a number of pieces. */
export function readCounted(typed: string): number | null {
  const text = typed.trim()
  return /^\d+$/.test(text) && isCounted(Number(text)) ? Number(text) : null
}

/** «+3», or «−3» with the real minus sign, which is as wide as the plus. */
export const formatDifference = (difference: number) => (difference < 0 ? `−${-difference}` : `+${difference}`)

/** Why something may still have to arrive from one of the roles. Null when nothing says so, which does not mean that all is here. */
function explainContact(who: string, what: string, contact: Contact, now: number): string | null {
  if (contact.state === 'never') return `${who} non si è mai collegata al server: può avere ${what} non ancora arrivati.`
  if (contact.state === 'unsteady') return `${who} si collega a tratti: può avere ${what} non ancora arrivati.`
  if (contact.state === 'away') return `${who} non è in contatto: l'ultima volta ${atTime(contact.seenAt, now)}. Può avere ${what} non ancora arrivati.`
  return null
}

const WHO = {
  cashier: { name: 'La cassa', what: 'ordini o annullamenti' },
  operator: { name: "L'app dell'operatore", what: 'carichi o conteggi' },
} as const

/** A device that was replaced by another one. What it had left when last heard of is not all: it may have gone on without the network. */
export function explainAwaited({ role, replacedAt, seenAt, queued }: Awaited, now: number): string {
  const { name, what } = WHO[role]
  const left = queued ? `, con ${queued === 1 ? '1 operazione' : `${queued} operazioni`} da inviare` : ''
  const seen = seenAt === null ? "non si sa quando si è collegata l'ultima volta" : `si è collegata l'ultima volta ${atTime(seenAt, now)}${left}`
  return `${name} sostituita ${atTime(replacedAt, now)} può avere ${what} non ancora arrivati: ${seen}.`
}

const ofCashier = (contact: Contact, now: number) => explainContact(WHO.cashier.name, WHO.cashier.what, contact, now)

/** What may be missing on a device of the operator: only what is known, without ever saying that everything is here. */
export function missingHere(status: SyncStatus, syncedAt: number | null, doubtful: boolean, cashier: Contact, now: number, awaited: readonly Awaited[] = []): string[] {
  if (doubtful) return ['I dati si stanno ricontrollando con il server: possono mancare ordini o annullamenti.']
  if (status === 'online') return [ofCashier(cashier, now), ...awaited.map((device) => explainAwaited(device, now))].filter((text) => text !== null)
  const last = syncedAt === null ? 'I dati della cassa non sono mai arrivati.' : `I dati della cassa risalgono ${atTime(syncedAt, now)}.`
  if (status === 'waiting') return [`Connessione in corso. ${last}`]
  return [`${status === 'offline' ? 'Senza rete' : 'Senza sincronizzazione'}. ${last}`]
}

/** What may be missing on the server. */
export const missingOnServer = (cashier: Contact, operator: Contact, now: number, awaited: readonly Awaited[] = []): string[] =>
  [ofCashier(cashier, now), explainContact(WHO.operator.name, WHO.operator.what, operator, now), ...awaited.map((device) => explainAwaited(device, now))].filter((text) => text !== null)
