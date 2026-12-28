import { readonly, ref, type Ref } from 'vue'

export type AppUpdate = {
  /** A new version has been downloaded and waits for the user. */
  available: Readonly<Ref<boolean>>
  /** Switches to the new version and reloads the app. */
  apply: () => void
  /** Hides the proposal until the app is opened again or another version arrives. */
  postpone: () => void
}

/** Registers the service worker, which makes the app open offline, and watches for new versions. */
export function watchForUpdates(): AppUpdate {
  const available = ref(false)
  let registration: ServiceWorkerRegistration | undefined

  const propose = () => {
    // With no active version this is the first installation, not an update.
    if (registration?.waiting && registration.active) available.value = true
  }

  const register = async () => {
    registration = await navigator.serviceWorker.register('/sw.js')
    const followInstallation = () => registration?.installing?.addEventListener('statechange', propose)
    propose()
    followInstallation()
    registration.addEventListener('updatefound', followInstallation)

    // An installed app can stay open for days, and the browser only looks for updates when a page loads.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') registration?.update().catch(() => {})
    })
  }

  if ('serviceWorker' in navigator) {
    register().catch((error: unknown) => console.error('Service worker not registered', error))
  }

  return {
    available: readonly(available),
    apply() {
      const waiting = registration?.waiting
      // Another tab has already applied the update.
      if (!waiting) return location.reload()
      waiting.addEventListener('statechange', () => {
        if (waiting.state === 'activated') location.reload()
      })
      waiting.postMessage({ type: 'SKIP_WAITING' })
    },
    postpone: () => void (available.value = false),
  }
}
