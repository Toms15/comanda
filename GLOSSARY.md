# Comanda

Gestione degli ordini di uno stand per un singolo evento di due serate: la cassa incassa e crea gli ordini, l'operatore li prepara e li consegna.

## Language

### Evento

**Serata** (`evening`):
Il periodo di vendita aperto e chiuso dalla cassa, a cui appartiene ogni ordine. L'evento ne ha due.
_Avoid_: Sessione, turno, servizio, `session`

**Chiusura** (`evening.close`):
La fine di una serata, decisa dalla cassa anche se resta qualcosa in sospeso. Dopo la chiusura non si confermano altri ordini.
_Avoid_: Fine turno

**Riapertura** (`evening.reopen`):
Il ritorno all'ultima serata chiusa per errore, con gli stessi ordini, incasso e numeri. Possibile solo se nessun'altra è aperta.
_Avoid_: Nuova serata

**Ordine tardivo**:
Un ordine arrivato al server dopo la chiusura della sua serata. Vale come gli altri, ma viene segnalato.

**Sessione** (`session`):
L'accesso autenticato di un utente su un dispositivo.
_Avoid_: Usarlo per indicare la serata

**Coda** (`queue`):
Le operazioni fatte su un dispositivo che il server non ha ancora confermato. Appartiene all'utente che le ha fatte: finché non è vuota, su quel dispositivo entra solo lui.

**Operazione rifiutata** (`refused`):
Un'operazione che il server ha detto di non accettare. Resta salvata sul dispositivo con il motivo, e si può riprovare.
_Avoid_: Errore, operazione persa

**QR dell'ordine**:
Il codice con cui la cassa passa un ordine all'operatore senza rete. Un ordine molto lungo ne ha più d'uno, numerati. «Mostrato» non vuol dire letto: lo è solo quando l'ordine risulta ricevuto.
_Avoid_: Scontrino, ricevuta

**QR di annullamento**:
Il codice con cui la cassa dice all'operatore, senza rete, che un ordine è annullato. Vale anche se l'operatore non ha ancora ricevuto l'ordine.
_Avoid_: QR dell'ordine, storno

**QR delle scorte**:
Il codice con cui l'operatore passa alla cassa carichi, correzioni, conteggi e stati dei prodotti che la cassa potrebbe non avere ancora. Nell'app è «QR per la cassa».
_Avoid_: Inventario, listino

**Ordine importato**:
Un ordine che l'operatore ha letto dal QR. È lo stesso ordine della cassa, e lo può portare al server chiunque dei due si colleghi per primo.
_Avoid_: Copia, ordine dell'operatore

**Posto** (`seat`):
Il diritto di lavorare come cassa o come operatore. Per ogni ruolo lo ha un solo dispositivo per volta; l'admin non ne ha bisogno.
_Avoid_: Licenza, sessione

**Subentro** (`takeover`):
Il passaggio confermato del posto a un altro dispositivo. Richiede la rete.
_Avoid_: Trasferimento, cambio utente

**Generazione** (`generation`):
Il numero d'ordine dei subentri di un ruolo. Ciò che è deciso in una generazione più alta vale su ciò che è deciso in una precedente.
_Avoid_: Versione

**Dispositivo sostituito**:
Un dispositivo che ha perso il posto per un subentro. Smette di lavorare appena lo apprende, ma la sua coda è accettata lo stesso.
_Avoid_: Dispositivo bloccato, scollegato

### Listino

**Listino** (`price list`):
Le categorie e i prodotti con i loro prezzi, preparati dall'admin.
_Avoid_: Menu, catalogo

**Categoria** (`category`):
Un gruppo di prodotti del listino. Se non è attiva, nessuno dei suoi prodotti è in vendita.

**Prodotto** (`product`):
Ciò che si vende, con un nome e un prezzo. Non si elimina: si disattiva, così gli ordini passati restano leggibili.
_Avoid_: Articolo, voce

### Ordini

**Ordine** (`order`):
L'insieme di prodotti pagato da un cliente e confermato dalla cassa. Una volta confermato non si modifica: si annulla e se ne crea un altro.
_Avoid_: Comanda, scontrino, ticket

**Foglietto**:
Il tagliando di carta prenumerato consegnato al cliente. Appartiene a un solo ordine e non si riusa, nemmeno se l'ordine viene annullato e rifatto.
_Avoid_: Scontrino, ricevuta, biglietto

**Numero ordine**:
Il numero stampato sul foglietto dell'ordine, usato per chiamare il cliente. Può ripetersi se i blocchi di foglietti ripartono, quindi non identifica l'ordine in modo univoco.
_Avoid_: ID ordine

**Annullamento**:
La decisione della cassa di invalidare un ordine confermato. È distinto dallo stato di preparazione.
_Avoid_: Eliminazione, cancellazione

**Nuovo arrivo** (`arrival`):
Un ordine che il dispositivo dell'operatore non conosceva, finché non è comparso sullo schermo. Si segnala una volta sola. È distinto dallo stato «nuovo», che dura finché la preparazione non inizia.

**Da verificare**:
La condizione di un ordine annullato e consegnato senza che la cassa sapesse della consegna, finché la cassa non dichiara se i soldi sono stati restituiti o incassati.
_Avoid_: Conflitto, errore

**Servizio**:
Il periodo in cui l'operatore ha acceso il suono dei nuovi ordini con «Inizia servizio». Riguarda solo quel dispositivo, e finisce chiudendo l'app.
_Avoid_: Usarlo per indicare la serata

### Denaro

**Incasso**:
La somma degli ordini validi in contanti. Esclude gli annullati e quelli ancora da verificare, e include quelli annullati dopo la consegna per cui la cassa ha dichiarato «Soldi incassati».
_Avoid_: Fatturato, fondo cassa

### Scorte

**Movimento** (`stock movement`):
Una variazione della quantità di un prodotto, che si somma alle altre e non viene mai modificata.

**Giacenza**:
La somma di tutti i movimenti di un prodotto. Prosegue da una serata all'altra senza azzerarsi.
_Avoid_: Scorta attuale, stock

**Quantità iniziale** (`initial quantity`):
I pezzi di un prodotto prima di ogni vendita, decisi dall'admin. Un prodotto senza quantità iniziale ha scorta illimitata.
_Avoid_: Giacenza iniziale

**Soglia** (`low stock threshold`):
La quantità sotto la quale la cassa è avvisata che un prodotto sta finendo.

**Carico**:
Il movimento che aggiunge pezzi pronti alla vendita.
_Avoid_: Rifornimento

**Correzione**:
Il movimento opposto che riporta un carico sbagliato alla quantità vera. Riguarda un solo carico, non la giacenza contata.
_Avoid_: Modifica, annullamento

**In rifacimento** (`reworking`):
Lo stato di un prodotto di cui l'operatore sta preparando altri pezzi. Si vende ancora, se ne restano.

**Esaurito** (`sold out`):
Il prodotto che la cassa non dovrebbe più vendere, perché la giacenza è finita o perché l'operatore lo ha dichiarato.

**Conteggio**:
La verifica, a serata chiusa, di quanti pezzi di un prodotto ci sono davvero.
_Avoid_: Inventario

**Rettifica** (`stock adjustment`):
Il movimento con la differenza tra i pezzi contati e la giacenza nota in quel momento. Ciò che arriva dopo si somma ancora.
_Avoid_: Azzeramento, reset
