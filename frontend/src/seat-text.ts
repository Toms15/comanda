import type { Rival, SeatRole } from './seat'
import { atTime } from './sync-text'

/** What changes from one role to the other. */
export const SEAT_TEXT = {
  cashier: { busy: 'La cassa è già attiva su un altro dispositivo', works: 'la cassa è attiva', stopped: 'Qui non si possono più fare ordini.' },
  operator: { busy: "L'operatore è già attivo su un altro dispositivo", works: "l'operatore lavora", stopped: 'Qui non arrivano più i nuovi ordini da preparare.' },
} as const satisfies Record<SeatRole, object>

/** What is known of the device that has the seat, without ever saying that it has sent everything. */
export function rivalFacts(rival: Rival | null, now: number): string[] {
  if (!rival) return ["Non si sa nulla dell'altro dispositivo."]
  const { contact, queued } = rival
  const unknown = 'Non si sa se ha ancora operazioni da inviare.'
  if (!('seenAt' in contact)) return ["Non si sa quando l'altro dispositivo si è collegato l'ultima volta.", unknown]
  const seen =
    contact.state === 'away'
      ? `L'altro dispositivo non si sente ${forLong(contact.ago)}: l'ultima volta ${atTime(contact.seenAt, now)}.`
      : "L'altro dispositivo si è collegato pochi secondi fa: forse qualcuno lo sta usando."
  if (queued === null) return [seen, unknown]
  if (queued === 0) return [seen, 'In quel momento non aveva operazioni da inviare, ma può averne fatte altre dopo.']
  return [seen, `In quel momento aveva ancora ${queued === 1 ? '1 operazione' : `${queued} operazioni`} da inviare.`]
}

function forLong(ago: number): string {
  const minutes = Math.floor(ago / 60_000)
  if (minutes < 1) return 'da meno di un minuto'
  if (minutes < 60) return minutes === 1 ? 'da 1 minuto' : `da ${minutes} minuti`
  const hours = Math.floor(minutes / 60)
  return hours === 1 ? "da più di un'ora" : `da più di ${hours} ore`
}
