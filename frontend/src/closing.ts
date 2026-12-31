/** What is still to be done when an evening is closed. It only warns: none of it stops the cashier. */
export type Unfinished = {
  /** Of every evening. */
  open: number
  /** Of every evening. */
  toVerify: number
  /** Operations that leave by themselves. */
  queued: number
  /** Operations the server will never accept. */
  refused: number
  /** The server has lost something, and nobody knows yet what. */
  doubtful: boolean
  /** After this evening another one is still open: opened on a device that did not know of this one. */
  another: boolean
}

export const sameUnfinished = (a: Unfinished, b: Unfinished) => (Object.keys(a) as (keyof Unfinished)[]).every((key) => a[key] === b[key])
export const nothingUnfinished = ({ another: _, ...rest }: Unfinished) => !Object.values(rest).some(Boolean)
