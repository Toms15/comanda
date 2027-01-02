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

const seenAgo = z.optional(z.nullable(count))
const presence = z.object({ operator_seen_ago: seenAgo, cashier_seen_ago: seenAgo })

/**
 * Milliseconds since each of them last synced, or null if never. Undefined if the server does not say: each role is told only of
 * the other one, and the server may be an older one.
 */
export function readSeen(data: unknown): { operator?: number | null; cashier?: number | null } {
  const { operator_seen_ago: operator, cashier_seen_ago: cashier } = presence.safeParse(data).data ?? {}
  return { operator, cashier }
}

const saved = z.object({ operator_cursor: z.optional(z.nullable(count)), cashier_cursor: z.optional(z.nullable(count)) })

/** Up to where the device at work in the other role has saved the log. Null also if the server does not say it, as an older one. */
export function readTheirCursor(data: unknown): number | null {
  const { operator_cursor: operator, cashier_cursor: cashier } = saved.safeParse(data).data ?? {}
  return operator ?? cashier ?? null
}

const ourRefusal = z.object({ message: z.literal('') })

/**
 * Whether a 403 comes from our server, of any version: it has no message, while a filter in front of it answers with a page or
 * with words of its own. `PresenceTest` makes sure of it.
 */
export const isOurRefusal = (data: unknown): boolean => ourRefusal.safeParse(data).success

const known = z.object({ types: z.array(z.string()) })

/** The operations the server understands. None if it does not say, as those made before it did. */
export const readTypes = (data: unknown): string[] => known.safeParse(data).data?.types ?? []

/** What the server says about the operations it was sent. `unsaved`: those in neither list, still to be sent. */
export type Answers = { accepted: string[]; refused: { id: string; reason: string }[]; unsaved: string[] }

/** Apart from the page: they count even when this version of the app does not understand the news. Null if it is no answer at all. */
export function readAnswers(data: unknown, sent: Operation[]): Answers | null {
  const answer = answers.safeParse(data).data
  if (!answer) return null
  const result: Answers = { accepted: [], refused: [], unsaved: [] }
  for (const { id } of sent) {
    const refusal = answer.refused.find((other) => other.id === id)
    if (answer.accepted.includes(id)) result.accepted.push(id)
    else if (refusal) result.refused.push({ id, reason: refusal.reason })
    else result.unsaved.push(id)
  }
  return result
}
