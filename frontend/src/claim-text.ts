import type { Claim, Role, User } from './session'

export const ROLE_NAME: Record<Role, string> = { cashier: 'Cassa', operator: 'Operatore', admin: 'Admin' }

const ownerOf = ({ username, role }: Claim) => (username === null ? `un utente «${ROLE_NAME[role]}»` : `«${username}»`)
const both = new Intl.ListFormat('it', { type: 'disjunction' })

/** What is on the device, and who has to enter. */
export function describeClaims(claims: Claim[]): string {
  const count = claims.reduce((sum, claim) => sum + claim.count, 0)
  const what = count === 0 ? 'dati da ricontrollare con il server' : count === 1 ? "un'operazione da inviare" : `${count} operazioni da inviare`
  const is = count === 1 ? "c'è" : 'ci sono'
  return `Su questo dispositivo ${is} ${what}: può entrare solo ${both.format(claims.map(ownerOf))}.`
}

/** What to tell somebody who cannot enter. */
export function explainClaims(claims: Claim[], user: User): string {
  const before = claims.find(({ username }) => username === user.username)
  if (before) {
    return `${describeClaims(claims)} Ma ora «${user.username}» è ${ROLE_NAME[user.role]}, e prima era ${ROLE_NAME[before.role]}: chi gestisce l'app deve ridargli quel ruolo finché non sono partite.`
  }
  return `${describeClaims(claims)} Tu usa un altro dispositivo, o aspetta che siano partite.`
}
