export type ScanProblem = { title: string; steps: string[] }

const isInstalled = () => matchMedia('(display-mode: standalone)').matches

/** Tells the user in Italian what to do when the camera or the reader does not start. */
export function explainScanProblem(error: unknown, installed = isInstalled()): ScanProblem {
  switch (error instanceof DOMException && error.name) {
    case 'NotAllowedError':
      return installed ? DENIED_IN_APP : DENIED_IN_BROWSER
    case 'NotFoundError':
    case 'OverconstrainedError':
      return {
        title: 'Questo dispositivo non ha una fotocamera utilizzabile.',
        steps: ['Usa un iPhone o un iPad, oppure collega una fotocamera e riprova.'],
      }
    case 'NotReadableError':
    case 'AbortError':
      return {
        title: 'La fotocamera non risponde.',
        steps: ['Chiudi le altre app che la stanno usando, per esempio una videochiamata.', 'Tocca «Riprova».'],
      }
    case 'SecurityError':
      return {
        title: 'Da questo indirizzo la fotocamera non si può usare.',
        steps: ["Apri l'app dal suo indirizzo ufficiale, che inizia con https://."],
      }
    default:
      return {
        title: 'Il lettore non si è avviato.',
        steps: ['Tocca «Riprova».', "Se succede ancora, collegati a internet, chiudi del tutto l'app e riaprila."],
      }
  }
}

const DENIED_IN_APP: ScanProblem = {
  title: 'Il permesso per la fotocamera è negato.',
  steps: [
    "Chiudi del tutto l'app: apri il selettore delle app e trascinala verso l'alto.",
    'Riaprila, torna qui e tocca «Avvia fotocamera». Alla richiesta scegli «Consenti».',
    'Se la richiesta non compare, apri Impostazioni, poi Apps, poi Safari (sui sistemi meno recenti Safari è già in Impostazioni). In «Fotocamera» scegli «Chiedi», poi riapri questa app.',
    "Non eliminare l'app dalla schermata Home: cancelleresti i dati non ancora inviati.",
  ],
}

const DENIED_IN_BROWSER: ScanProblem = {
  title: 'Il permesso per la fotocamera è negato.',
  steps: [
    "In Safari tocca il pulsante del menu nella barra dell'indirizzo, poi «Impostazioni sito web». Se non lo vedi, tocca prima i tre puntini.",
    'In «Fotocamera» scegli «Consenti».',
    'Ricarica la pagina e tocca «Avvia fotocamera».',
    'Se non basta, apri Impostazioni, poi Apps, poi Safari (sui sistemi meno recenti Safari è già in Impostazioni), e in «Fotocamera» scegli «Chiedi».',
  ],
}
