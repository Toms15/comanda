/** Two rounds of the other device: the answer to one may have been lost. */
const MARGIN_MS = 5000

/**
 * What the other device can be taken to have received from the server. Nobody says it: it is known only that a thing is on the server, and
 * when the other device last asked for news. So it has to have asked well after the thing was there. In doubt it has not. The time is not
 * that of the clock, which may be put right just when the network comes back, and after a restart everything starts again.
 */
export function createPassing(now = () => performance.now()) {
  const since = new Map<string, number>()
  let before = now()
  /** At each answer of the server. `onServer` is all there is to follow, `ago` how long before that answer the other device had asked. */
  return (onServer: string[], ago: number | null): string[] => {
    // The answer may have taken long to get here: what is sure is that the server gave it after the one before.
    const answered = before
    before = now()
    const ids = new Set(onServer)
    for (const id of since.keys()) if (!ids.has(id)) since.delete(id)
    for (const id of ids) if (!since.has(id)) since.set(id, before)
    return ago === null ? [] : onServer.filter((id) => answered - ago >= since.get(id)! + MARGIN_MS)
  }
}
