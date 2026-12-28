import { readonly, ref, type Ref } from 'vue'

export type AppUpdate = {
  /** There is a new version, which is installed only if the user asks for it. */
  available: Readonly<Ref<boolean>>
  applying: Readonly<Ref<boolean>>
  /** An Italian message telling the user what to do when the update failed, or null. */
  problem: Readonly<Ref<string | null>>
  /** Installs the new version and reloads the app. If it fails the current version keeps working. */
  apply: () => Promise<void>
  /** Looks for a new version now, and proposes it even if it had been postponed. */
  look: () => void
  /** Hides the proposal until the app is opened again. */
  postpone: () => void
}

/** While a page holds it, public/sw-consent.js lets a new version install. */
const CONSENT_LOCK = 'comanda.update'
const TIMEOUT = 30_000
const FAILED = "L'aggiornamento non è riuscito. Controlla la connessione e riprova: intanto puoi continuare a lavorare."

/** Registers the service worker, which makes the app open offline, and watches for new versions. */
export function watchForUpdates(): AppUpdate {
  const available = ref(false)
  const applying = ref(false)
  const problem = ref<string | null>(null)
  let postponed = false
  let registration: ServiceWorkerRegistration | undefined

  const followInstallation = () => {
    const worker = registration?.installing
    // With no active version this is the first installation, not an update.
    if (!worker || !registration?.active) return
    worker.addEventListener('statechange', () => {
      // Redundant: refused for lack of consent. Activated: approved in another tab, while this one is still old.
      if (worker.state === 'redundant' || worker.state === 'activated') available.value = !postponed
    })
  }

  // Fails without a connection: the next check will tell.
  const check = () => registration?.update().catch(() => {})

  const register = async () => {
    // The browser's HTTP cache must not hide a change to the imported script.
    registration = await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' })
    followInstallation()
    registration.addEventListener('updatefound', followInstallation)
    // A version refused earlier leaves no trace: look for it again at every opening, except the very first.
    if (registration.active) void check()

    // An installed app can stay open for days, and the browser only looks for updates when a page loads.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') void check()
    })
  }

  if ('serviceWorker' in navigator) {
    register().catch((error: unknown) => console.error('Service worker not registered', error))
  }

  return {
    available: readonly(available),
    applying: readonly(applying),
    problem: readonly(problem),
    async apply() {
      if (!registration || applying.value) return
      applying.value = true
      problem.value = null
      try {
        await installLatest(registration)
        location.reload()
      } catch {
        applying.value = false
        problem.value = FAILED
      }
    },
    look() {
      postponed = false
      void check()
    },
    postpone() {
      postponed = true
      available.value = false
    },
  }
}

/** Resolves when the latest version is active, holding the user's consent only in the meantime. */
function installLatest(registration: ServiceWorkerRegistration): Promise<void> {
  // Shared, so that two tabs can ask at the same time.
  return navigator.locks.request(CONSENT_LOCK, { mode: 'shared' }, () =>
    Promise.race([
      install(registration),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Update timed out')), TIMEOUT)),
    ]),
  )
}

async function install(registration: ServiceWorkerRegistration): Promise<void> {
  // An attempt already running may have been refused just before the consent: the update must not join it.
  if (registration.installing && (await becomesActive(registration.installing))) return
  await registration.update()
  // Nothing installing means nothing newer: another tab has already applied it.
  if (registration.installing && !(await becomesActive(registration.installing))) throw new Error('Update not installed')
}

function becomesActive(worker: ServiceWorker): Promise<boolean> {
  return new Promise((resolve) => {
    worker.addEventListener('statechange', () => {
      if (worker.state === 'activated') resolve(true)
      if (worker.state === 'redundant') resolve(false)
    })
  })
}
