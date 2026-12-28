// The mini version: the same checks for about a third of the size.
import * as z from 'zod/mini'

const id = z.int().check(z.positive())
const count = z.int().check(z.nonnegative())

const category = z.object({ id, name: z.string(), position: count, active: z.boolean() })
const product = z.pipe(
  z.object({ id, category_id: id, name: z.string(), price_cents: count, position: count, active: z.boolean() }),
  z.transform(({ category_id: categoryId, price_cents: priceCents, ...rest }) => ({ ...rest, categoryId, priceCents })),
)

const syncPage = z.object({
  // An unknown type makes the whole page invalid: skipping it would lose it for good, because the cursor would move on.
  entries: z.array(
    z.discriminatedUnion('type', [
      z.object({ type: z.literal('category'), data: category }),
      z.object({ type: z.literal('product'), data: product }),
    ]),
  ),
  cursor: count,
  more: z.boolean(),
})

/** What the server has after a cursor. */
export type SyncPage = z.infer<typeof syncPage>
export type SyncEntry = SyncPage['entries'][number]

/** Null when the answer is not a valid page after that cursor, for example the login page of a hotspot. */
export function readSyncPage(data: unknown, after: number): SyncPage | null {
  const page = syncPage.safeParse(data).data
  if (!page) return null
  // News that do not move the cursor would be requested again forever.
  const hasNews = page.more || page.entries.length > 0
  return hasNews ? (page.cursor > after ? page : null) : page.cursor === after ? page : null
}
