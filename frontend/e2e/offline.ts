import type { Page } from '@playwright/test'

/**
 * The first visit has stored the app on the device, and the service worker answers for it. It waits for the events
 * themselves: the server of these tests answers one request at a time, and with many devices the download can take long.
 */
export const readyOffline = (page: Page) =>
  page.evaluate(async () => {
    const { serviceWorker } = navigator
    const controlled = new Promise((resolve) => serviceWorker.addEventListener('controllerchange', resolve, { once: true }))
    await serviceWorker.ready
    if (!serviceWorker.controller) await controlled
  })

/** As when the network comes back: the app syncs at once, and the test does not wait for its next round, up to 15 seconds away. */
export const syncNow = (page: Page) => page.evaluate(() => void dispatchEvent(new Event('online')))

/** Another transaction keeps the orders, or another table, busy, so nothing can be saved, until the title of the page is «libero». */
export const keepDatabaseBusy = (page: Page, table = 'orders') =>
  page.evaluate(
    (table) =>
      new Promise<void>((started) => {
        const opening = indexedDB.open('comanda')
        opening.onsuccess = () => {
          const orders = opening.result.transaction(table, 'readwrite').objectStore(table)
          const keepBusy = () => {
            if (document.title !== 'libero') orders.count().onsuccess = keepBusy
            else opening.result.close()
          }
          keepBusy()
          started()
        }
      }),
    table,
  )
export const freeDatabase = (page: Page) => page.evaluate(() => void (document.title = 'libero'))
