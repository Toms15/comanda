<script setup lang="ts">
import { Ban, CircleCheck, TriangleAlert } from '@lucide/vue'
import type { Read } from '../exchange-qr'
import { useLocalStore } from '../injection'
import type { Scanned, ScannedCancel } from '../local-store'
import type { OrderCancel, OrderStatus } from '../operations'
import { STATUS_TEXT } from '../status-text'
import ScanQr, { type Outcome, type UnreadableText } from './ScanQr.vue'

/** The operator takes in the orders from the cashier's screen, and the cancellations. */
const open = defineModel<boolean>('open', { required: true })
const store = useLocalStore()

const UNREADABLE: UnreadableText = {
  foreign: { title: 'Non è un QR della cassa', advice: 'Inquadra quello che la cassa apre con «Mostra QR».' },
  damaged: { title: 'QR non valido', advice: 'Il contenuto è incompleto o rovinato: non ho salvato nulla. Chiedi alla cassa di mostrarlo di nuovo; se succede ancora, fatti dire a voce che cosa contiene.' },
  newer: { title: 'QR di una versione più nuova', advice: "Questa app non lo conosce: non ho salvato nulla. Appena c'è rete tocca «Aggiorna ora»; intanto fatti dire a voce che cosa contiene." },
  misplaced: { title: 'Questo QR è per la cassa', advice: 'Contiene le scorte: lo deve leggere la cassa, da «Ordini» con «Scansiona QR». Non ho salvato nulla.' },
}

async function keep(read: Read): Promise<Outcome> {
  if (read.type === 'order') return lookOfOrder(await store.importOrder(read.order))
  if (read.type === 'cancel') return lookOfCancel(read.cancel.data, await store.importCancel(read.cancel, read.slip))
  throw new Error('Not for the operator')
}

function lookOfOrder({ order, known }: Scanned): Outcome {
  const title = known ? 'Già presente' : 'Importato'
  if (order.cancellation) return { icon: TriangleAlert, class: 'border-destructive', title: `${title}, ma è annullato`, advice: 'Non prepararlo.', slip: order }
  const where = `È in «${STATUS_TEXT[order.status].list}».`
  return known
    ? { icon: TriangleAlert, class: 'border-foreground', title, advice: `Questo ordine c'era già: non ne ho aggiunto un altro. ${where}`, slip: order }
    : { icon: CircleCheck, class: 'border-success', title, advice: where, slip: order }
}

/** What to do with it depends on how far it had got here: the cashier may not know. */
const STOP: Record<OrderStatus, string> = {
  new: 'Non prepararlo.',
  preparing: 'Smetti di prepararlo.',
  ready: 'È pronto, ma non consegnarlo.',
  delivered: "L'avevi già consegnato: dillo alla cassa, che deve decidere dei soldi.",
}

function lookOfCancel({ order_id, reason }: OrderCancel['data'], { slip, order, known }: ScannedCancel): Outcome {
  const look = { icon: Ban, class: 'border-destructive', slip }
  if (order) {
    const confirmed = order.cancellation!.seen ? '' : ' Poi tocca «Ho visto» sulla sua scheda.'
    return { ...look, title: known ? 'Già annullato' : 'Ordine annullato', advice: `${STOP[order.status]}${confirmed}` }
  }
  const waiting = "Quest'ordine non è ancora arrivato qui. Se te l'hanno detto a voce, non prepararlo; se arriva, sarà già annullato."
  const run = async () => {
    await store.seeCancellation(order_id)
    return { ...look, title: 'Annullamento visto', advice: "Se l'ordine arriva, lo trovi tra i «Conclusi»." }
  }
  return { ...look, title: 'Ordine annullato', advice: waiting, items: reason ? [`Motivo: ${reason}`] : [], action: { label: 'Ho visto', run } }
}
</script>

<template>
  <ScanQr v-model:open="open" :wanted="['order', 'cancel']" :unreadable="UNREADABLE" :keep="keep" />
</template>
