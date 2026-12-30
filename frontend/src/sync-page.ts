// The mini version: the same checks for about a third of the size.
import * as z from 'zod/mini'
import { operation, type Operation } from './operations'

const id = z.int().check(z.positive())
const count = z.int().check(z.nonnegative())

const category = z.object({ id, name: z.string(), position: count, active: z.boolean() })
const product = z.pipe(
  z.object({
    id,
    category_id: id,
    name: z.string(),
    price_cents: count,
    position: count,
    active: z.boolean(),
    // Missing in the entries written before products had a quantity: they are unlimited.
    initial_quantity: z._default(z.nullable(count), null),
    low_stock_threshold: z._default(count, 0),
  }),
  z.transform(
    ({
      category_id: categoryId,
      price_cents: priceCents,
      initial_quantity: initialQuantity,
      low_stock_threshold: lowStockThreshold,
      ...rest
    }) => ({ ...rest, categoryId, priceCents, initialQuantity, lowStockThreshold }),
  ),
)

const syncPage = z.object({
  // An unknown type makes the whole page invalid: skipping it would lose it for good, because the cursor would move on.
  entries: z.array(
    z.discriminatedUnion('type', [
      z.object({ type: z.literal('category'), data: category }),
      z.object({ type: z.literal('product'), data: product }),
      z.object({ type: z.literal('operation'), data: operation }),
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

const answers = z.object({
  accepted: z.array(z.string()),
  refused: z.array(z.object({ id: z.nullable(z.string()), reason: z.string() })),
})

const presence = z.object({ operator_seen_ago: z.nullable(count) })

/** Milliseconds since the operator last synced, or null if never. Undefined if the server does not say: it may be an older one. */
export const readOperatorSeen = (data: unknown): number | null | undefined => presence.safeParse(data).data?.operator_seen_ago

/** What the server says about the operations it was sent. Those in neither list are still to be sent. */
export type Answers = { accepted: string[]; refused: { id: string; reason: string }[] }

/** Apart from the page: they count even when this version of the app does not understand the news. */
export function readAnswers(data: unknown, sent: Operation[]): Answers {
  const { accepted = [], refused = [] } = answers.safeParse(data).data ?? {}
  return {
    accepted: sent.filter(({ id }) => accepted.includes(id)).map(({ id }) => id),
    refused: sent.flatMap(({ id }) => {
      const reason = refused.find((answer) => answer.id === id)?.reason
      return reason === undefined ? [] : [{ id, reason }]
    }),
  }
}
