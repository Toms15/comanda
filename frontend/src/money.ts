const MAX_PRICE_CENTS = 99999

/** Reads a price typed in euros into integer cents, or explains in Italian what to do. Never goes through floats. */
export function parsePrice(text: string): { cents: number } | { problem: string } {
  const typed = text.replace(/^\s*€|€\s*$/g, '').trim()
  if (!typed) return { problem: 'Scrivi il prezzo, per esempio 3,50.' }

  const [, euros, decimals = ''] = /^([0-9]+)(?:[.,]([0-9]+))?$/.exec(typed) ?? []
  if (!euros) return { problem: 'Prezzo non valido. Scrivi solo cifre e virgola, per esempio 3,50.' }
  // Also stops «1.000», which could mean one euro or a thousand.
  if (decimals.length > 2) return { problem: 'Scrivi al massimo due cifre dopo la virgola, per esempio 3,50.' }

  const cents = Number(euros) * 100 + Number(decimals.padEnd(2, '0'))
  if (cents > MAX_PRICE_CENTS) return { problem: `Il prezzo massimo è ${formatPrice(MAX_PRICE_CENTS)} €. Controlla la virgola.` }
  return { cents }
}

/** 350 → «3,50», without the euro sign: the same text can be edited and read again. */
export function formatPrice(cents: number): string {
  const digits = String(cents).padStart(3, '0')
  return `${digits.slice(0, -2)},${digits.slice(-2)}`
}
