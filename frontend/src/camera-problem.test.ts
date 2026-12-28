import { expect, test } from 'vitest'
import { explainScanProblem } from './camera-problem'

const failure = (name: string) => new DOMException('', name)
const text = (error: unknown, installed = true) => {
  const { title, steps } = explainScanProblem(error, installed)
  return [title, ...steps].join(' ')
}

test('a denied permission is restored differently in the installed app and in the browser', () => {
  expect(text(failure('NotAllowedError'), true)).toMatch(/Chiudi del tutto l'app.*Consenti.*Impostazioni.*Fotocamera/)
  expect(text(failure('NotAllowedError'), false)).toMatch(/barra dell'indirizzo.*Impostazioni sito web.*Fotocamera.*Consenti/)
})

test('restoring the permission never costs the orders still on the device', () => {
  expect(text(failure('NotAllowedError'), true)).toContain("Non eliminare l'app")
})

test.each([
  ['NotFoundError', 'non ha una fotocamera'],
  ['OverconstrainedError', 'non ha una fotocamera'],
  ['NotReadableError', 'altre app'],
  ['AbortError', 'altre app'],
  ['SecurityError', 'https://'],
])('%s says what to do', (name, expected) => {
  expect(text(failure(name))).toContain(expected)
})

test('any other failure concerns the reader, not the camera', () => {
  expect(text(new TypeError('Failed to fetch'))).toContain('Il lettore non si è avviato')
})
