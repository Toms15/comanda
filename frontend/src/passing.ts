/**
 * Up to where the log of the server is known, at its last answer: to this device, and to the one at work in the other role, which has
 * saved everything up to there. Null if it is not known, or there is more to receive.
 */
export type Reach = { mine: number | null; theirs: number | null }

/**
 * What the other device has received from the server. It asks for the news after a cursor, which it moves only when it saves them: an
 * answer that gets lost moves nothing. So it has a thing if its cursor has got to where the log was when this device first knew that the
 * thing was on the server. In doubt it has not, and after a restart everything starts again.
 */
export function createPassing() {
  const since = new Map<string, number>()
  /** At each answer of the server. `onServer` is all there is to follow, as of that answer. */
  return (onServer: string[], { mine, theirs }: Reach): string[] => {
    // It may be receiving another log: where things were in the one before says nothing.
    if (mine === null) {
      since.clear()
      return []
    }
    const ids = new Set(onServer)
    for (const id of since.keys()) if (!ids.has(id)) since.delete(id)
    for (const id of ids) if (!since.has(id)) since.set(id, mine)
    return theirs === null ? [] : onServer.filter((id) => theirs >= since.get(id)!)
  }
}
