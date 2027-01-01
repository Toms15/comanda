import type { Operation } from './operations'

/** Operations sent in one request. The server takes up to 100. */
const BLOCK = 50
/** How many times in a row a block fails before asking whether it is the block or the server. */
const PATIENCE = 3
/** 50, 7, 1: three steps to find the operation that stops all the others. */
const SHRINK = 7

/** `closings`: whether those of the evenings can go too. */
export type Pending = (limit: number, held: ReadonlySet<string>, closings: boolean) => Promise<Operation[]>

/**
 * Chooses what to send, so that one block that always fails never stops the rest of the queue for good. After a few failures
 * it sends nothing once: if the server answers, the trouble is in the block, and the next one is smaller. An operation that
 * fails even alone is held: the others go on, and it is tried again by itself, for as long as it takes. Since the news do not
 * get here with a request that fails, each of its failures is followed by a request without it.
 * Nothing ever leaves the queue from here.
 */
export function createBlocks(pending: Pending) {
  let size = BLOCK
  let failures = 0
  let asking = false
  let trial = false
  /** A trial has failed: if nothing else has to be sent, the next request is only for the news. */
  let resting = false
  let block: Operation[] = []
  /** In the order in which they are tried again. */
  const held = new Set<string>()
  /** Of those held, the ones that have failed again alone. */
  const stubborn = new Set<string>()

  const hold = (id: string) => {
    if (trial) stubborn.add(id)
    held.delete(id)
    held.add(id)
  }
  const release = (id: string) => {
    held.delete(id)
    stubborn.delete(id)
  }
  // An evening should not seem closed before its orders. Once they have had another chance, it is late enough.
  const closings = () => [...held].every((id) => stubborn.has(id))
  const others = (limit: number) => pending(limit, held, closings())

  return {
    /** `reading`: the news go on from the page before, and a request that fails would stop them halfway. */
    async next(reading = false): Promise<Operation[]> {
      trial = false
      if (asking) return []
      block = await others(size)
      if (block.length > 0 || held.size === 0 || resting || reading) return block
      const waiting = await pending(Infinity, new Set(), true)
      for (const id of [...held]) {
        const operation = waiting.find((other) => other.id === id)
        if (operation) {
          trial = true
          return (block = [operation])
        }
        // Sent by another tab, or of another role.
        release(id)
      }
      return (block = await others(size))
    },

    /** The server has answered. `unsaved`: the operations it could not save, which are to be sent again. */
    answered(unsaved: string[]) {
      resting = false
      if (asking) {
        asking = false
        // The server is there, so it was the block.
        if (size === 1) hold(block[0]!.id)
        size = size === 1 ? BLOCK : Math.max(1, Math.floor(size / SHRINK))
        failures = PATIENCE - 1
        return
      }
      const last = block.length < size
      for (const { id } of block) {
        if (unsaved.includes(id)) hold(id)
        else release(id)
      }
      if (trial) return
      if (last) size = BLOCK
      failures = size < BLOCK ? PATIENCE - 1 : 0
    },

    /** No answer that makes sense: nobody knows whether the operations were saved. */
    failed() {
      if (asking) {
        // It is the server, or the network: the block has nothing to do with it.
        asking = false
        failures = 0
      } else if (trial) {
        hold(block[0]!.id)
        resting = true
      } else if (block.length > 0 && ++failures >= PATIENCE) asking = true
    },

    /** Something can be sent at once: not what has just failed. */
    async hasMore() {
      return (await others(1)).length > 0 || (trial && held.size > 0 && !held.has(block[0]!.id))
    },
    isHolding: () => held.size > 0,
  }
}
