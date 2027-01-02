import type { Api } from './api'
import type { LocalStore } from './local-store'
import { readSeat } from './seat'

/** `changed`: another device has the seat now, and the user has to be asked again. `unanswered`: nobody knows whether it is done. */
export type Takeover = 'taken' | 'changed' | 'signed-out' | 'unanswered' | 'storage'

type Options = { api: Api; store: Pick<LocalStore, 'identify' | 'hearSeat'>; now?: () => number }

/**
 * Takes the seat of the device of generation `seen`, the one the user was told about. Only the server can give it. Sent again after
 * a lost answer it changes nothing, and if it is not, the next sync says who has it.
 */
export async function takeOver({ api, store, now = Date.now }: Options, seen: number | null): Promise<Takeover> {
  try {
    const identity = await store.identify()
    if (!identity) return 'signed-out'
    const { role, device, generation = null } = identity
    const result = await api('POST', '/api/takeover', { role, device, generation, seen }).catch(() => null)
    if (result?.status === 401 || result?.status === 403) return 'signed-out'
    const seat = readSeat(result?.data)
    // Nobody has it any more: the server has lost the seats.
    if (result?.status === 409 && !seat) return 'changed'
    if (!seat || seat.role !== role) return 'unanswered'
    await store.hearSeat(seat, now())
    return seat.active ? 'taken' : 'changed'
  } catch (error) {
    console.error('Local data not available', error)
    return 'storage'
  }
}
