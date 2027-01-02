import * as z from 'zod/mini'
import type { Contact } from './contact'
import type { Role } from './session'

// Only one device at a time works as the cashier, and one as the operator: the one that has the seat. The server gives it, with
// a generation that grows at each takeover: see backend/app/Sync/Seats.php.

/**
 * `active`: this device has the seat. `receiving`: it has just taken it, and cannot work until it has received everything.
 * `standby`: another device has it, and this one never had. `replaced`: another device has taken it.
 */
export type SeatState = 'active' | 'receiving' | 'standby' | 'replaced'

/** As this device last heard, kept also without the network. `generation` is its own, or else the highest it has heard of. */
export type Seat = { state: SeatState; generation: number; since: number }

export type SeatRole = Exclude<Role, 'admin'>

/** What the device says of itself at each sync. What it does not know is left out. */
export type SeatRequest = { role: SeatRole; device: string; generation?: number; holding?: boolean; queued?: number; refused?: number }

/** The device that has the seat in place of this one. `queued` is what it still had to send when last heard of, null if nobody knows. */
export type Rival = { generation: number; since: number; contact: Contact; queued: number | null }

/**
 * A device that is not at work and may still have something to send, or refused operations to try again. `replacedAt` is null if it
 * has never been at work. The times are by the clock of this device.
 */
export type Awaited = { id: number; role: SeatRole; replacedAt: number | null; seenAt: number | null; queued: number | null; refused: number | null }

const count = z.int().check(z.nonnegative())
const role = z.enum(['cashier', 'operator'])
const seat = z.discriminatedUnion('active', [
  z.object({ role, active: z.literal(true), generation: count }),
  z.object({ role, active: z.literal(false), generation: count, since_ago: count, seen_ago: z.nullable(count), queued: z.nullable(count) }),
])
export type SeatAnswer = z.infer<typeof seat>

/** Null when the server says nothing that makes sense, as an older one: then nothing changes. */
export const readSeat = (data: unknown): SeatAnswer | null => z.object({ seat }).safeParse(data).data?.seat ?? null

const awaited = z.object({
  awaited: z.array(z.object({ id: count, role, replaced_ago: z.nullable(count), seen_ago: z.nullable(count), queued: z.nullable(count), refused: z.nullable(count) })),
})
export const readAwaited = (data: unknown, at: number): Awaited[] =>
  (awaited.safeParse(data).data?.awaited ?? []).map(({ id, role, replaced_ago, seen_ago, queued, refused }) => ({
    id, role, replacedAt: replaced_ago === null ? null : at - replaced_ago, seenAt: seen_ago === null ? null : at - seen_ago, queued, refused,
  }))

/** Until the server has said anything there is nobody else to give way to: so it was before the seats. */
export const canWork = (seat: Seat | null | undefined) => !seat || seat.state === 'active'
const isHolding = ({ state }: Seat) => state === 'active' || state === 'receiving'

export const describeSeat = (role: SeatRole, device: string, seat: Seat | undefined, left: { queued: number; refused: number } | null): SeatRequest => ({
  role,
  device,
  ...(seat && { generation: seat.generation, holding: isHolding(seat) }),
  ...left,
})

/**
 * What an answer changes, or null. Generations only go up: an answer about a lower one is late, or comes from a server gone back to
 * a backup, and says nothing. `complete`: this device already has what was on the server.
 */
export function followSeat(known: Seat | undefined, answer: SeatAnswer, at: number, complete: boolean): Seat | null {
  const { active, generation } = answer
  if (active) {
    if (!known) return { state: complete ? 'active' : 'receiving', generation, since: at }
    return generation > known.generation ? { state: 'receiving', generation, since: at } : null
  }
  const since = at - answer.since_ago
  if (!known) return { state: 'standby', generation, since }
  if (isHolding(known)) return generation >= known.generation ? { state: 'replaced', generation, since } : null
  return generation > known.generation ? { ...known, generation, since } : null
}
