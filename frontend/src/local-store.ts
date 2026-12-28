import { Dexie, type DexieOptions, type EntityTable, type Table } from 'dexie'
import { onSale, type Category, type CategoryOnSale, type Product } from './on-sale'
import type { SyncPage } from './sync-page'

export type SyncState = {
  /** Position in the server's log up to which this device has received everything. */
  cursor: number
  /** When everything on the server was last received, or null if it never happened. */
  syncedAt: number | null
}

type Database = Dexie & {
  categories: EntityTable<Category, 'id'>
  products: EntityTable<Product, 'id'>
  /** Operations waiting to be sent, in the order they were made. */
  queue: Table<unknown, number>
  /** Single values, each under its own key. */
  meta: Table<SyncState, 'sync'>
}

/** The data cashier and operator work on. */
export type LocalStore = {
  priceList: () => Promise<CategoryOnSale[]>
  queued: () => Promise<number>
  syncState: () => Promise<SyncState>
  /** Saves a page received after the given cursor together with the new cursor, or nothing at all. */
  applyPage: (after: number, page: SyncPage, at: number) => Promise<void>
}

/** Once a version is on the devices it never changes: new tables and indexes go in a new `version()`, which keeps the data. */
export function openDatabase(options?: DexieOptions): Database {
  const db = new Dexie('comanda', options) as Database
  db.version(1).stores({ categories: 'id', products: 'id', queue: '++', meta: '' })
  return db
}

export function createLocalStore(db: Database): LocalStore {
  const syncState = async () => (await db.meta.get('sync')) ?? { cursor: 0, syncedAt: null }

  return {
    priceList: () =>
      db.transaction('r', db.categories, db.products, async () =>
        onSale(await db.categories.toArray(), await db.products.toArray()),
      ),
    queued: () => db.queue.count(),
    syncState,

    applyPage: (after, page, at) =>
      db.transaction('rw', db.categories, db.products, db.meta, async () => {
        const { cursor, syncedAt } = await syncState()
        // Another tab has moved on in the meantime: this page would bring old data back.
        if (cursor !== after) return
        // In order: the latest entry about the same item wins.
        for (const { type, data } of page.entries) {
          if (type === 'category') await db.categories.put(data)
          else await db.products.put(data)
        }
        await db.meta.put({ cursor: page.cursor, syncedAt: page.more ? syncedAt : at }, 'sync')
      }),
  }
}
