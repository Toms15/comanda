import { describe, expect, test } from 'vitest'
import { formatPrice, parseAmount, parsePrice } from './money'

describe('typing a price', () => {
  test.each([
    ['3,50', 350],
    ['3.50', 350],
    ['3', 300],
    ['3,5', 350],
    ['0,05', 5],
    ['0', 0],
    ['007', 700],
    ['  3,50 € ', 350],
    ['€3,50', 350],
    ['999,99', 99999],
    // As floats these would be 111.00000000000001, 828.9999999999999 and 1998.9999999999998 cents.
    ['1,11', 111],
    ['8,29', 829],
    ['19,99', 1999],
  ])('%j is %i cents', (text, cents) => {
    expect(parsePrice(text)).toEqual({ cents })
  })

  test.each([
    ['', 'Scrivi il prezzo, per esempio 3,50.'],
    ['   ', 'Scrivi il prezzo, per esempio 3,50.'],
    ['€', 'Scrivi il prezzo, per esempio 3,50.'],
    ['tre', 'Prezzo non valido. Scrivi solo cifre e virgola, per esempio 3,50.'],
    ['3,', 'Prezzo non valido. Scrivi solo cifre e virgola, per esempio 3,50.'],
    [',50', 'Prezzo non valido. Scrivi solo cifre e virgola, per esempio 3,50.'],
    ['-3', 'Prezzo non valido. Scrivi solo cifre e virgola, per esempio 3,50.'],
    ['3 50', 'Prezzo non valido. Scrivi solo cifre e virgola, per esempio 3,50.'],
    ['3,50,0', 'Prezzo non valido. Scrivi solo cifre e virgola, per esempio 3,50.'],
    ['1.234,50', 'Prezzo non valido. Scrivi solo cifre e virgola, per esempio 3,50.'],
    ['1e2', 'Prezzo non valido. Scrivi solo cifre e virgola, per esempio 3,50.'],
    ['٣', 'Prezzo non valido. Scrivi solo cifre e virgola, per esempio 3,50.'],
    ['3,505', 'Scrivi al massimo due cifre dopo la virgola, per esempio 3,50.'],
    ['1.000', 'Scrivi al massimo due cifre dopo la virgola, per esempio 3,50.'],
    ['1000', 'Il prezzo massimo è 999,99 €. Controlla la virgola.'],
    ['9'.repeat(40), 'Il prezzo massimo è 999,99 €. Controlla la virgola.'],
  ])('%j is refused with what to do', (text, problem) => {
    expect(parsePrice(text)).toEqual({ problem })
  })
})

test.each([
  [350, '3,50'],
  [5, '0,05'],
  [0, '0,00'],
  [1999, '19,99'],
  [99999, '999,99'],
])('%i cents are shown as %s, which can be typed again', (cents, text) => {
  expect(formatPrice(cents)).toBe(text)
  expect(parsePrice(text)).toEqual({ cents })
})

describe('typing the amount received', () => {
  test.each([
    ['37,50', 3750],
    ['200', 20_000],
    ['1500 €', 150_000],
  ])('%j is %i cents', (text, cents) => {
    expect(parseAmount(text)).toEqual({ cents })
  })

  test.each([
    ['', "Scrivi l'importo ricevuto, per esempio 37,50."],
    ['1.000', 'Scrivi al massimo due cifre dopo la virgola, per esempio 37,50.'],
    ['venti', 'Importo non valido. Scrivi solo cifre e virgola, per esempio 37,50.'],
    ['20000', "L'importo massimo è 9999,99 €. Controlla la virgola."],
  ])('%j is refused with what to do', (text, problem) => {
    expect(parseAmount(text)).toEqual({ problem })
  })
})
