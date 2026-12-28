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
