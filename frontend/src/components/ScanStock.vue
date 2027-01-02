<script setup lang="ts">
import { CircleCheck, TriangleAlert } from '@lucide/vue'
import type { Read } from '../exchange-qr'
import { useLocalStore } from '../injection'
import { changesOf, newsOf } from '../stock'
import ScanQr, { type Outcome, type UnreadableText } from './ScanQr.vue'

/** The cashier takes in the loads and the states of the products from the operator's screen. */
const open = defineModel<boolean>('open', { required: true })
const store = useLocalStore()

/** More would push the buttons out of a phone: each product says it anyway. */
const SHOWN = 5

const UNREADABLE: UnreadableText = {
  foreign: { title: "Non è un QR dell'operatore", advice: "Inquadra quello che l'operatore apre da «Scorte» con «QR per la cassa»." },
  damaged: { title: 'QR non valido', advice: "Il contenuto è incompleto o rovinato: le scorte non sono cambiate. Chiedi all'operatore di mostrarlo di nuovo." },
  newer: { title: 'QR di una versione più nuova', advice: "Questa app non lo conosce: le scorte non sono cambiate. Appena c'è rete tocca «Aggiorna ora»; intanto fatti dire a voce che cosa è pronto o esaurito." },
  misplaced: { title: "Questo QR è per l'operatore", advice: "È di un ordine o di un annullamento: lo deve leggere l'operatore. Non ho salvato nulla." },
}

async function keep(read: Read): Promise<Outcome> {
  if (read.type !== 'stock') throw new Error('Not for the cashier')
  const added = await store.importStock(read.operations)
  const more = read.group < read.groups ? ` Non è finito: è il gruppo ${read.group} di ${read.groups}, scansiona il prossimo.` : ''
  if (added.length === 0) return { icon: TriangleAlert, class: 'border-foreground', title: 'Niente di nuovo', advice: `Questi carichi e stati c'erano già: non li ho contati di nuovo.${more}` }

  const news = added.flatMap((operation) => (operation.type === 'stock.adjustment' ? [] : newsOf(operation)))
  const changes = changesOf(news, await store.priceList())
  const others = changes.length - SHOWN
  const unknown = new Set(news.map(({ productId }) => productId)).size - changes.length
  const counted = new Set(added.flatMap(({ type, data }) => (type === 'stock.adjustment' ? data.product_id : []))).size
  const notes = [
    others > 0 && (others === 1 ? 'È cambiato anche un altro prodotto.' : `Sono cambiati anche altri ${others} prodotti.`),
    unknown > 0 && (unknown === 1 ? 'Un prodotto qui non è in vendita.' : `${unknown} prodotti qui non sono in vendita.`),
    counted > 0 && (counted === 1 ? "C'è anche il conteggio di un prodotto." : `Ci sono anche i conteggi di ${counted} prodotti.`),
    'Le disponibilità sono già aggiornate.',
  ]
  return {
    icon: CircleCheck,
    class: 'border-success',
    title: 'Scorte aggiornate',
    items: changes.slice(0, SHOWN).map(({ name, text }) => `${name}: ${text}`),
    advice: `${notes.filter(Boolean).join(' ')}${more}`,
  }
}
</script>

<template>
  <ScanQr v-model:open="open" :wanted="['stock']" :unreadable="UNREADABLE" :keep="keep" />
</template>
