// Imported by the generated service worker. A waiting version becomes active as soon as every page is closed,
// so without the user's consent a new version must not even finish installing.
// The consent is a lock held by the page that asked for the update (src/update.ts): it ends with the attempt,
// or with the page, and can never approve a later version.
self.addEventListener('install', (event) => {
  // The first installation needs no consent.
  if (!self.registration.active) return
  // Async, so that a browser without Web Locks refuses the version too: an error thrown outside waitUntil would let it install.
  event.waitUntil(
    (async () => {
      const { held } = await self.navigator.locks.query()
      if (!held.some((lock) => lock.name === 'comanda.update')) throw new Error('Update not approved by the user')
      await self.skipWaiting()
    })(),
  )
})
