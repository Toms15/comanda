const MAX_PRICE_CENTS = 99_999
const MAX_AMOUNT_CENTS = 999_999

type Typed = { cents: number } | { problem: string }
type Wording = { missing: string; invalid: string; tooHigh: string; example: string; max: number }

/** Reads a price typed in euros into integer cents, or explains in Italian what to do. */
export const parsePrice = (text: string) =>
  parseEuros(text, {
    missing: 'Scrivi il prezzo',
    invalid: 'Prezzo non valido',
    tooHigh: 'Il prezzo massimo',
    example: '3,50',
    max: MAX_PRICE_CENTS,
  })

/** The same, for the money received from a customer. */
export const parseAmount = (text: string) =>
  parseEuros(text, {
    missing: "Scrivi l'importo ricevuto",
    invalid: 'Importo non valido',
    tooHigh: "L'importo massimo",
    example: '37,50',
    max: MAX_AMOUNT_CENTS,
  })

/** Never goes through floats. */
function parseEuros(text: string, { missing, invalid, tooHigh, example, max }: Wording): Typed {
  const typed = text.replace(/^\s*€|€\s*$/g, '').trim()
  if (!typed) return { problem: `${missing}, per esempio ${example}.` }

  const [, euros, decimals = ''] = /^([0-9]+)(?:[.,]([0-9]+))?$/.exec(typed) ?? []
  if (!euros) return { problem: `${invalid}. Scrivi solo cifre e virgola, per esempio ${example}.` }
  // Also stops «1.000», which could mean one euro or a thousand.
  if (decimals.length > 2) return { problem: `Scrivi al massimo due cifre dopo la virgola, per esempio ${example}.` }

  const cents = Number(euros) * 100 + Number(decimals.padEnd(2, '0'))
  if (cents > max) return { problem: `${tooHigh} è ${formatPrice(max)} €. Controlla la virgola.` }
  return { cents }
}

/** 350 → «3,50», without the euro sign: the same text can be edited and read again. */
export function formatPrice(cents: number): string {
  const digits = String(cents).padStart(3, '0')
  return `${digits.slice(0, -2)},${digits.slice(-2)}`
}
