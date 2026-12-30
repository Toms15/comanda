import type { OperatorContact } from './operator-contact'
import type { SyncStatus } from './sync'

/** What the status bar says: the state in one or two words and, if something is wrong, what to do. */
export const SYNC_TEXT: Record<SyncStatus, { label: string; advice: string | null }> = {
  waiting: { label: 'Connessione in corso…', advice: null },
  online: { label: 'Online', advice: null },
  offline: {
    label: 'Offline',
    advice: "Il server non risponde: controlla la connessione. L'app riprova da sola e i dati salvati restano qui.",
  },
  failing: {
    label: 'Non sincronizzato',
    advice: "Il server ha un problema. L'app riprova da sola e i dati salvati restano qui.",
  },
  invalid: {
    label: 'Non sincronizzato',
    advice:
      'Questo dispositivo non capisce i dati che arrivano. Se compare «Aggiorna ora», toccalo appena puoi. Altrimenti controlla di essere sulla rete giusta. I dati salvati restano qui.',
  },
  'signed-out': {
    label: 'Accesso scaduto',
    advice: 'I dati salvati restano qui, ma non si aggiornano. Quando puoi, accedi di nuovo.',
  },
  storage: {
    label: 'Dati non salvati',
    advice: "Questo dispositivo non riesce a salvare i dati. Chiudi l'app e riaprila, senza mai eliminarla.",
  },
}

const time = new Intl.DateTimeFormat('it-IT', { timeZone: 'Europe/Rome', hour: '2-digit', minute: '2-digit' })
const day = new Intl.DateTimeFormat('it-IT', { timeZone: 'Europe/Rome', day: '2-digit', month: '2-digit' })

/** «20:41», with the day if it is not today. */
export function formatSyncTime(at: number, now: number): string {
  return day.format(at) === day.format(now) ? time.format(at) : `${day.format(at)}, ${time.format(at)}`
}

/** What the cashier reads about the operator. `warn`: they have not been heard of for too long. */
export function operatorText(status: SyncStatus, operator: OperatorContact, now: number): { text: string; warn: boolean } {
  // Without the server the operator may well be there.
  if (status !== 'online' || operator.state === 'unknown') return { text: 'non si sa', warn: false }
  if (operator.state === 'never') return { text: 'mai visto', warn: true }
  if (operator.state === 'here') return { text: 'collegato', warn: false }
  if (operator.state === 'unsteady') return { text: 'a tratti', warn: true }
  return { text: `visto ${longAgo(operator.ago, operator.seenAt, now)}`, warn: true }
}

const HOUR = 3_600_000

function longAgo(ago: number, at: number, now: number): string {
  if (ago < 60_000) return `${Math.floor(ago / 1000)} s fa`
  if (ago < HOUR) return `${Math.floor(ago / 60_000)} min fa`
  return day.format(at) === day.format(now) ? `alle ${time.format(at)}` : `il ${day.format(at)}`
}

/** Whether the states of the orders can be trusted, and since when they are what they are. */
export function freshnessText(status: SyncStatus, syncedAt: number | null, operator: OperatorContact, now: number): { text: string; warn: boolean } {
  if (syncedAt === null) return { text: 'Gli stati di preparazione non sono ancora arrivati dal server.', warn: true }
  const since = formatSyncTime(syncedAt, now)
  if (status === 'waiting') return { text: `Stati di preparazione delle ${since}. Controllo se sono cambiati…`, warn: false }
  const without = status === 'offline' ? 'Senza rete' : 'Senza sincronizzazione'
  if (status !== 'online') return { text: `${without} gli stati di preparazione possono non essere aggiornati: risalgono alle ${since}.`, warn: true }
  if (operator.state === 'away') {
    return { text: `L'operatore non è collegato: i suoi stati risalgono alle ${formatSyncTime(operator.seenAt, now)}.`, warn: true }
  }
  return { text: `Stati di preparazione aggiornati alle ${since}.`, warn: false }
}
