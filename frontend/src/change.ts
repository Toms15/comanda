/** The banknotes customers pay with, in cents. */
export const BANKNOTES = [500, 1000, 2000, 5000, 10_000]

/** What to give back, or what is still missing. In whole cents. */
export const changeFor = (total: number, received: number): { change: number } | { missing: number } =>
  received >= total ? { change: received - total } : { missing: total - received }
