// Imported by the generated service worker. A waiting version becomes active as soon as every page is closed,
// so without the user's consent a new version must not even finish installing.
// The consent is a lock held by the page that asked for the update (src/update.ts): it ends with the attempt,
// or with the page, and can never approve a later version.
self.addEventListener('install', (event) => {
  // The first installation needs no consent.
  if (!self.registration.active) return
  event.waitUntil(
    self.navigator.locks.query().then(({ held }) => {
      if (!held.some((lock) => lock.name === 'comanda.update')) throw new Error('Update not approved by the user')
      return self.skipWaiting()
    }),
  )
})
