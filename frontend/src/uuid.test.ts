import { createHash } from 'node:crypto'
import { expect, test } from 'vitest'
import { nameUuid } from './uuid'

test('is the standard version 5 UUID, whatever the length of the name', () => {
  const namespace = '6ba7b810-9dad-11d1-80b4-00c04fd430c8'
  expect(nameUuid(namespace, 'www.example.com')).toBe('2ed6657d-e927-568b-95e1-2665a8aea6a2')

  // The lengths around the end of a block, where the padding changes.
  for (let length = 0; length < 130; length++) {
    const name = 'x'.repeat(length)
    const hash = createHash('sha1').update(Buffer.from(namespace.replaceAll('-', ''), 'hex')).update(name).digest('hex')
    const id = nameUuid(namespace, name).replaceAll('-', '')
    expect(id.slice(0, 12) + id.slice(13, 16) + id.slice(17)).toBe(hash.slice(0, 12) + hash.slice(13, 16) + hash.slice(17, 32))
  }
})
