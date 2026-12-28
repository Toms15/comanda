import { expect, test } from 'vitest'
import { formatSyncTime } from './sync-text'

test('the last sync is shown in Italian time, with the day only when it is not today', () => {
  const at = Date.UTC(2026, 7, 14, 21, 50)

  expect(formatSyncTime(at, at + 60_000)).toBe('23:50')
  expect(formatSyncTime(at, at + 20 * 60_000)).toBe('14/08, 23:50')
})
