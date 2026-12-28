# Webapp Cassa / Operatore per evento (PWA offline-first)

Status: ready-for-agent

I termini di dominio seguono `GLOSSARY.md`.

## Problema

Uno stand vende cibo e bevande durante un evento di due serate. La cassa incassa in contanti e l'operatore prepara e consegna. Oggi manca uno strumento che faccia arrivare gli ordini dalla cassa all'operatore, tenga il conto delle scorte e dia un incasso affidabile.

La rete è l'hotspot di un cellulare e può sparire in qualsiasi momento. Un ordine già pagato non può andare perso, comparire due volte o bloccare la fila perché manca il segnale.

## Soluzione

Una PWA per due iPad, uno alla cassa e uno all'operatore, più un'area admin accessibile da qualsiasi dispositivo.

- La cassa e l'operatore lavorano sempre sui dati locali. La rete serve solo a sincronizzare.
- Quando la rete manca, ordini, annullamenti e carichi passano da un iPad all'altro con un QR.
- Lo stesso dato arrivato da QR e da server conta una volta sola.
- Ogni ordine ha il numero del foglietto prenumerato consegnato al cliente, senza stampante.
- L'interfaccia è in italiano, la valuta è EUR e il fuso orario è Europe/Rome.

### Principi non negoziabili

1. **Local-first.** Cassa e operatore leggono e scrivono solo sul database locale. Nessuna loro azione attende il server.
2. **Un ordine pagato non si perde mai.** Il server non rifiuta un ordine valido per motivi di business (scorta negativa, numero duplicato, prodotto disattivato, serata chiusa, dispositivo sostituito): lo salva e segnala l'anomalia.
3. **Idempotenza.** Ogni ordine e ogni operazione ha un UUID generato dal client. Invii ripetuti producono un solo effetto.
4. **Autori definiti.** Solo la cassa crea, annulla e verifica ordini, e apre o chiude serate. Solo l'operatore modifica lo stato di preparazione e lo stato dei prodotti. Solo l'admin modifica il listino. Le scorte sono movimenti che si sommano.
5. **Soldi in centesimi interi.** Nome e prezzo del prodotto sono copiati nella riga d'ordine alla conferma.
6. **Stato della rete sempre visibile**, basato sull'esito reale delle sincronizzazioni e non su `navigator.onLine`.

## User story

### Accesso e dispositivi

1. Come utente, voglio accedere con un account già creato, così da usare solo le funzioni del mio ruolo.
2. Come cassa o operatore, voglio che dopo il primo accesso l'app si apra offline con il mio utente, così da lavorare anche senza rete.
3. Come cassa o operatore, voglio che una sessione scaduta mi chieda di rientrare senza cancellare nulla, così da non perdere gli ordini in coda.
4. Come cassa o operatore, voglio che il logout sia bloccato e spiegato se ci sono operazioni in coda, così da non perderle per errore.
5. Come cassa o operatore, voglio subentrare con un altro iPad dopo una conferma che avvisa dei dati non sincronizzati, così da sostituire un dispositivo guasto.
6. Come cassa, voglio che dopo un subentro la numerazione riparta dal numero più alto noto al server, così da non riusare numeri per sbaglio.
7. Come cassa, voglio che gli ordini rimasti sul vecchio iPad siano comunque accettati e segnalati, così da non perdere vendite.
8. Come admin, voglio accedere da più dispositivi insieme, così da lavorare da computer o telefono.
9. Come utente, voglio essere guidato ad aggiungere l'app alla schermata Home e ad accedere da lì, così da avere l'app offline e i dati al posto giusto.

### Cassa: ordine

10. Come cassa, voglio una griglia di prodotti per categoria con tasti grandi, così da comporre l'ordine in fretta.
11. Come cassa, voglio aumentare e diminuire le quantità nel carrello e vedere sempre il totale, così da comunicarlo al cliente.
12. Come cassa, voglio svuotare il carrello con una conferma, così da ricominciare senza errori accidentali.
13. Come cassa, voglio dover inserire il nome del cliente, così che l'operatore possa chiamarlo.
14. Come cassa, voglio un avviso non bloccante se un ordine aperto ha lo stesso nome, così da sapere che conta il numero.
15. Come cassa, voglio aggiungere una nota libera fino a 140 caratteri, così da segnalare richieste e allergie.
16. Come cassa, voglio vedere ben evidente il numero proposto prima della conferma, così da confrontarlo con il foglietto.
17. Come cassa, voglio correggere il numero con un tastierino e proseguire da lì, così da gestire foglietti saltati o un nuovo blocco.
18. Come cassa, voglio dover confermare se il numero appartiene a un ordine ancora aperto, così da evitare due clienti in attesa con lo stesso numero.
19. Come cassa, voglio solo una nota discreta se il numero è di un ordine già consegnato o annullato, così che i blocchi che ripartono non mi rallentino.
20. Come cassa, voglio calcolare il resto con pulsanti rapidi (importo esatto, 5, 10, 20, 50, 100 €) o un importo libero, così da non sbagliare.
21. Come cassa, voglio vedere quanto manca se l'importo non basta, senza essere bloccata, così da decidere io.
22. Come cassa, voglio che il resto resti visibile dopo la conferma e si azzeri con «Nuovo ordine», così da consegnarlo con calma.
23. Come cassa, voglio che un doppio tocco sulla conferma crei un solo ordine, così da non avere duplicati.
24. Come cassa, voglio una schermata di conferma con numero e nome in grande, così da controllare il foglietto.
25. Come cassa, voglio che un prezzo cambiato con il carrello aperto aggiorni il carrello e mi avvisi, così da incassare la cifra giusta.
26. Come cassa, voglio confermare ordini anche offline, così da non fermare la fila.

### Cassa: gestione ordini

27. Come cassa, voglio l'elenco degli ordini della serata con ricerca per numero o nome, così da trovarli subito.
28. Come cassa, voglio vedere per ogni ordine se è in coda, sul server o ricevuto dall'operatore, così da sapere quando intervenire.
29. Come cassa, voglio annullare un ordine con conferma e motivo facoltativo, così da correggere un errore.
30. Come cassa, voglio rifare un ordine annullato con un foglietto nuovo ritirando il vecchio, così che ogni foglietto indichi un solo ordine.
31. Come cassa, voglio scegliere se rimettere i prodotti a scorta, con la proposta «sì» solo se so che la preparazione non è iniziata, così da avere una giacenza corretta.
32. Come cassa, voglio dichiarare «Soldi restituiti» o «Soldi incassati» quando annullo un ordine che so già consegnato, così da avere un incasso esatto.
33. Come cassa, voglio che un ordine annullato che risulta consegnato diventi «da verificare», così da accorgermi del caso.
34. Come cassa, voglio chiudere la verifica con «Soldi restituiti» o «Soldi incassati», così che l'incasso coincida con il cassetto.

### Serate

35. Come cassa, voglio aprire una serata indicando il primo foglietto, con la proposta di continuare dalla serata precedente, così da partire in fretta.
36. Come cassa, voglio aprire e chiudere una serata anche offline, così da non dipendere dalla rete.
37. Come cassa, voglio essere avvisata alla chiusura se ci sono ordini aperti, ordini da verificare o operazioni non sincronizzate, così da decidere se proseguire.
38. Come cassa, voglio riaprire l'ultima serata se l'ho chiusa per errore e non ce n'è un'altra aperta, così da continuare con gli stessi totali e numeri.

### Operatore

39. Come operatore, voglio vedere gli ordini dal più vecchio, divisi in nuovo, in preparazione, pronto e consegnato, così da sapere cosa fare.
40. Come operatore, voglio vedere numero, nome, righe, nota molto evidente e tempo di attesa, così da non sbagliare.
41. Come operatore, voglio avanzare lo stato con un tocco e annullare l'ultima azione, così da lavorare in fretta e correggermi.
42. Come operatore, voglio un segnale sonoro e visivo per ogni nuovo ordine, attivato con «Inizia servizio», così da non perderne.
43. Come operatore, voglio che un ordine annullato resti evidenziato finché non confermo di averlo visto, così da non prepararlo.
44. Come operatore, voglio il totale delle quantità ancora da preparare per prodotto, così da organizzarmi.
45. Come operatore, voglio ricevere tutti i prodotti dell'ordine, bibite comprese, e consegnarlo solo completo, così da avere un unico flusso.
46. Come operatore, voglio avere sempre a portata «Scansiona QR», così da ricevere ordini senza rete.

### Scorte

47. Come admin, voglio impostare per ogni prodotto scorta illimitata o quantità, scorta iniziale e soglia, così da seguire solo ciò che serve.
48. Come operatore, voglio segnare un prodotto «in rifacimento», con quantità prevista facoltativa, così che la cassa lo sappia.
49. Come operatore, voglio registrare un carico con +10, +20, +30 o una quantità libera, così da aggiornare la giacenza e togliere «in rifacimento».
50. Come operatore, voglio correggere un carico sbagliato con un movimento contrario, così da mantenere la storia.
51. Come operatore, voglio segnare un prodotto esaurito, così che non venga venduto.
52. Come cassa, voglio vedere quantità disponibile e stato di ogni prodotto, aggiornati da soli con un avviso discreto, così da informare il cliente.
53. Come cassa, voglio un avviso sotto soglia, così da prevedere l'esaurimento.
54. Come cassa, voglio forzare con conferma la vendita di un prodotto non disponibile, così da servire chi accetta di aspettare.
55. Come admin o operatore, voglio inserire la quantità contata a serata chiusa, così che l'app registri la differenza come rettifica.
56. Come admin o operatore, voglio essere avvisato se mancano dati dalla cassa durante il conteggio, così da non fidarmi di una giacenza incompleta.

### Emergenza senza rete

57. Come cassa, voglio che un ordine non ricevuto entro 15 secondi sia evidenziato con «Mostra QR», così da passarlo all'operatore.
58. Come cassa, voglio la proposta del QR subito se la sincronizzazione fallisce, così da non aspettare inutilmente.
59. Come cassa, voglio mostrare il QR di qualunque ordine aperto e scorrere quelli in attesa uno dopo l'altro, così da recuperare un'interruzione.
60. Come cassa, voglio mostrare un QR di annullamento, così che l'operatore si fermi anche senza rete.
61. Come operatore, voglio sapere se una scansione è stata importata, era già presente o non è valida, così da agire di conseguenza.
62. Come operatore, voglio mostrare un QR con carichi e stati prodotto non ancora ricevuti dalla cassa, così da aggiornarla senza rete.
63. Come cassa, voglio scansionare il QR dell'operatore, così da vedere le nuove disponibilità.
64. Come cassa, voglio che l'app mi dica che senza rete non vede gli stati di preparazione, così da non basarmi su dati vecchi.
65. Come utente, voglio istruzioni chiare se il permesso della fotocamera è negato, così da ripristinarlo.

### Stato e affidabilità

66. Come cassa o operatore, voglio vedere sempre online/offline, ultima sincronizzazione e operazioni in coda, così da sapere se posso fidarmi dei dati.
67. Come cassa, voglio sapere quando l'operatore è stato visto l'ultima volta ed essere avvisata oltre i 15 secondi, così da usare il QR.
68. Come cassa o operatore, voglio essere invitato a lasciare l'app aperta se ci sono dati in coda, così che partano.
69. Come cassa o operatore, voglio che lo schermo resti acceso durante il servizio, o istruzioni per il blocco automatico se non è possibile, così da non interrompermi.
70. Come cassa o operatore, voglio che l'app non si aggiorni mai da sola durante il servizio, così da non perdere il lavoro in corso.
71. Come cassa o operatore, voglio una schermata «Pronto per l'evento», così da controllare tutto prima di iniziare.
72. Come utente, voglio una diagnostica con operazioni rifiutate, anomalie e stato dell'archiviazione, così da capire i problemi.
73. Come utente, voglio esportare in JSON il database locale, così da salvare i dati in emergenza.

### Incasso e admin

74. Come cassa o admin, voglio totale, numero ordini, scontrino medio, quantità e importi per prodotto e andamento per ora, per serata e complessivi, così da chiudere i conti.
75. Come cassa o admin, voglio vedere a parte annullati e da verificare, così da spiegare le differenze.
76. Come cassa, voglio il riepilogo anche offline, con il numero di ordini non sincronizzati, così da consultarlo sempre.
77. Come cassa o admin, voglio un CSV leggibile da Excel italiano, così da rielaborare i dati.
78. Come admin, voglio gestire categorie, prodotti, prezzi, ordinamento e prodotti attivi, così da preparare il listino.
79. Come admin, voglio che le modifiche raggiungano gli iPad senza toccare gli ordini confermati, così da non alterare l'incasso.
80. Come admin, voglio vedere ordini e incasso in sola lettura, così da seguire l'evento.
81. Come admin, voglio eliminare nomi e note dei clienti dopo l'evento, così da non conservare dati personali.
82. Come admin, voglio sapere quali iPad non hanno ancora ricevuto l'eliminazione, così da completarla.
83. Come responsabile tecnico, voglio azzerare i dati di prova conservando listino e utenti, così da iniziare l'evento puliti.

## Decisioni di implementazione

### Architettura

- **Backend:** Laravel 13, PHP 8.3+, MySQL, Sanctum in modalità SPA con cookie, Pest.
- **Frontend:** Vue 3 con TypeScript strict, Vite, Tailwind CSS v4, Vue Router, Dexie, vite-plugin-pwa, zod, Vitest. E2E con Playwright.
- Prima di installare si verificano versioni stabili e compatibilità. Le dipendenze restano al minimo.
- Backend e frontend sono due progetti nello stesso repo. La build statica è servita dalla root, sulla stessa origine dell'API. Le rotte API e Sanctum non finiscono mai nel fallback della SPA, né sul server né nel service worker.
- Niente Livewire, Inertia, rendering lato server o WebSocket.
- Sviluppo locale con Laravel Herd su macOS. Qualsiasi hosting PHP con MySQL e HTTPS deve bastare, senza processi sempre attivi.

### Moduli

- **Dominio client:** funzioni pure per totali, resto, numerazione, giacenze, incasso, unione delle operazioni e codifica QR. Non dipende da Vue, Dexie o rete.
- **Archivio locale:** comandi di cassa e operatore. Ogni comando è una sola transazione che aggiorna i dati e mette in coda le operazioni.
- **Motore di sincronizzazione:** coda, invio, ricezione, retry e stato della rete, con trasporto iniettabile.
- **Scambio QR:** trasforma operazioni in uno o più QR e viceversa.
- **Sync server:** valida, autorizza, applica le operazioni e restituisce le novità.
- **Listino e admin:** normali endpoint REST, solo online.

### Operazioni e unione

- Tutto ciò che cassa e operatore producono è un'**operazione** con UUID, tipo, autore, dispositivo, orario e contenuto. Le operazioni locali, quelle dal server e quelle da QR passano dalla **stessa funzione di unione**, il cui risultato non dipende dall'ordine di arrivo.
- Tipi: `evening.open`, `evening.close`, `evening.reopen`, `order.create`, `order.cancel`, `order.resolve`, `order.received`, `order.status`, `stock.movement`, `product.status`.
- `order.create` è immutabile. Stesso UUID e stesso contenuto: conferma. Contenuto diverso: resta l'originale e si registra un'anomalia.
- `order.status`, `product.status` e lo stato della serata hanno una sequenza generata dal loro autore: vale la più alta. Ogni subentro incrementa una generazione assegnata dal server, che si confronta prima della sequenza: due iPad dello stesso ruolo non possono entrare in conflitto.
- `order.cancel` è separato dallo stato di preparazione. Contiene motivo facoltativo, scelta sul rientro a scorta e, se la consegna era già nota, l'esito dei soldi.
- Un'operazione che arriva prima di ciò a cui si riferisce (annullamento o stato di un ordine ancora ignoto) viene conservata e applicata appena possibile.
- Un ordine può arrivare prima della sua serata, per esempio inoltrato dall'operatore. Il server lo salva con una serata provvisoria, completata dalla successiva `evening.open`.

### Stato dell'ordine, soldi e incasso

- Preparazione: `nuovo` → `in preparazione` → `pronto` → `consegnato`, con possibilità di tornare indietro. Un ordine è **aperto** se non è né consegnato né annullato.
- **Da verificare** è una condizione derivata: annullato, consegnato e senza esito dei soldi. Si chiude con `order.resolve`, che indica «Soldi restituiti» o «Soldi incassati». Se l'operatore corregge una consegna segnata per errore, la condizione decade.
- Conta nell'incasso un ordine non annullato, oppure annullato con esito «Soldi incassati». Tutti gli altri annullati sono esclusi e mostrati a parte.
- Il resto non viene salvato né sincronizzato e non influisce sull'incasso.
- CSV con separatore `;` e UTF-8 con BOM. Pagina e CSV dichiarano che si tratta di un riepilogo gestionale, non fiscale.

### Numerazione

- Il numero proposto è l'ultimo usato + 1. All'apertura della serata si propone di continuare dalla precedente.
- Il numero non è univoco: l'identità dell'ordine è l'UUID. La conferma è richiesta solo se il numero appartiene a un ordine che la cassa conosce come ancora aperto. In questo caso il server registra anche un'anomalia, senza rifiutare.

### Scorte

- La giacenza è la somma di movimenti append-only e prosegue tra le serate.
- I movimenti di vendita derivano da `order.create` e quelli di rientro da `order.cancel`, con UUID deterministici. La cassa non invia movimenti separati.
- Un ordine annullato e già consegnato non rientra a scorta. Se il rientro era stato registrato prima di scoprire la consegna, `order.resolve` lo compensa con un movimento contrario, anch'esso con UUID deterministico.
- Un carico dell'operatore porta con sé la sequenza di stato del prodotto e lo rimette `available`. I movimenti dell'admin non cambiano lo stato, che ha come unico autore l'operatore.
- Stati del prodotto: `available`, `reworking`, `sold_out`. A giacenza zero o negativa, un prodotto `available` è mostrato come esaurito. Un prodotto `reworking` con giacenza positiva resta vendibile. Zero e `sold_out` richiedono la vendita forzata.
- La rettifica da conteggio è disponibile solo a serata chiusa e registra la differenza tra quantità contata e giacenza nota.
- Se la cassa non conosce lo stato di preparazione aggiornato, l'annullamento propone di **non** rimettere a scorta.

### Protocollo di sincronizzazione

- Endpoint unico `POST /api/sync`. Il client invia dispositivo, cursore e operazioni in coda, a blocchi. Il server risponde con operazioni confermate, rifiuti motivati, novità dopo il cursore, nuovo cursore, ultima presenza dell'altro dispositivo ed epoca dei dati.
- Il server conserva il registro delle operazioni accettate. Il cursore è la posizione nel registro, monotona. Le scritture sono serializzate con un lock transazionale, così nessuna novità viene saltata.
- Anche le modifiche al listino generano novità nel registro. Un dispositivo nuovo ricostruisce tutto partendo dal cursore zero, a pagine.
- Un'operazione rifiutata non blocca le successive e resta visibile nella diagnostica.
- Polling ogni 3 secondi in primo piano. Sincronizzazione immediata dopo ogni operazione locale e al ritorno in primo piano. Backoff fino a 15 secondi, timeout sulle richieste, mai due sincronizzazioni in parallelo. Nessun uso di Background Sync.
- L'operatore genera `order.received` quando salva un ordine, da server o da QR.

### QR

- Tipi `order`, `cancel` e `stock`, con versione del formato, JSON compatto e correzione d'errore M. I contenuti lunghi si dividono in più QR numerati.
- Il QR conserva gli UUID originali. Quello dell'ordine include serata, numero, nome, nota, orario e righe con id prodotto, nome, quantità e prezzo, così da funzionare anche se l'operatore non conosce la serata o il prodotto.
- Chi scansiona valida con zod, unisce e mette in coda ciò che ha importato, marcato con la sua origine, **prima** dei propri cambi di stato. Il server accetta operazioni di un altro ruolo solo se marcate come ricevute da QR.
- Lettura con `barcode-detector` (ZXing WebAssembly). Il file wasm è servito dalla nostra origine e incluso nel precache.

### Accesso e dati personali

- Tre account con ruoli `cashier`, `operator` e `admin`, creati da comando Artisan o seeder. Nessuna registrazione pubblica. Il server controlla il ruolo su ogni tipo di operazione.
- Sessione lunga, adatta a più giorni. Un errore CSRF si recupera senza intervento; una sessione scaduta chiede il login e poi riprende la coda. Un utente diverso non può entrare su un dispositivo con operazioni in coda.
- Un solo dispositivo attivo per cassa e per operatore. Il dispositivo sostituito smette di creare ordini appena lo apprende, ma può ancora inviare la coda.
- Rate limiting sul login, validazione di ogni payload, nessuna credenziale nel repo.
- **Elimina dati clienti:** solo a serate chiuse, con conferma. Rimuove nomi e note da ordini, registro delle operazioni e dati locali degli iPad. Gli ordini arrivati dopo vengono ripuliti all'ingresso, e il confronto dei contenuti ignora nome e nota.
- **Azzera evento:** comando Artisan con conferma esplicita. Elimina ordini, serate, movimenti e registro, conserva listino e utenti e cambia l'epoca dei dati. Un dispositivo con un'epoca vecchia svuota i dati locali e le sue operazioni non vengono accettate. È l'unica eccezione al principio 2: va usato solo prima dell'evento.

### PWA e interfaccia

- Manifest `standalone`, orientamento orizzontale, icone e safe area. Precache completo (HTML, JS, CSS, font, icone, suoni, wasm), nessuna risorsa da CDN, limite di dimensione verificato.
- Minimo iPadOS/iOS 16.4, richiesto da Tailwind CSS v4. Consigliato 18.4 o successivo per il Wake Lock nell'app installata. I controlli riguardano le funzioni disponibili, non il modello.
- Aggiornamenti in modalità `prompt`. Le migrazioni del database locale non perdono la coda. Si richiede l'archiviazione persistente e se ne mostra l'esito.
- «Pronto per l'evento» controlla app installata, service worker, listino, archiviazione, fotocamera, audio, ultima sincronizzazione e altro dispositivo visibile.
- Layout per iPad orizzontale da 10 pollici in su, utilizzabile anche su iPhone per le prove. Area admin responsive.
- Testi grandi, contrasto alto, aree di tocco di almeno 48×48 px, nessuna azione affidata solo a hover o gesture. WCAG 2.1 AA, stati mai comunicati solo con il colore, `prefers-reduced-motion`. I messaggi di errore dicono cosa fare.

## Decisioni sui test

Un buon test verifica il comportamento osservabile dall'esterno, non i dettagli interni. Il repo è nuovo, quindi non ci sono test da prendere a modello.

### Punti di prova

1. **API HTTP (Pest).** Tutto il comportamento del server si prova da `POST /api/sync` e dagli endpoint admin, su MySQL reale. Casi: idempotenza, contenuto diverso con stesso UUID, stati fuori ordine, permessi per ruolo e origine QR, cursore, ordine valido mai rifiutato, incasso, carichi concorrenti, subentro, eliminazione dei dati clienti, epoca dei dati.
2. **Comandi dell'archivio locale (Vitest).** Si eseguono i comandi di cassa e operatore su un IndexedDB simulato con trasporto finto, e si osservano dati e coda. Casi: carrello e totali, resto esatto, in eccesso e insufficiente, numerazione, scorte, annullamento e verifica, coda e retry, QR, unione in ordini di arrivo diversi.
3. **App completa (Playwright).** Due contesti, cassa e operatore, contro il server reale.

Il calcolo di giacenze, incasso e unione esiste sia nel client sia nel server. I due usano **gli stessi casi di esempio** condivisi, così non possono divergere.

### Caso obbligatorio per le scorte

30 panini iniziali, la cassa ne vende 28, l'operatore ne carica 30 mentre la cassa ne vende altri 2. Alla fine tutti vedono 30, in qualunque ordine arrivino le operazioni.

### Scenari E2E

Ogni scenario si scrive insieme alla funzione che verifica.

1. Un ordine online compare all'operatore entro 5 secondi.
2. La cassa va offline, crea 5 ordini, ricarica l'app e torna online: arrivano tutti, una volta sola.
3. Un ordine importato da QR (payload simulato), poi entrambi online in ordine diverso: un solo ordine con lo stato corretto.
4. Risposta del server persa dopo il salvataggio: il nuovo invio non duplica.
5. Annullamento offline mentre l'operatore consegna: risulta «da verificare», e la scelta della cassa aggiorna l'incasso.
6. Sessione scaduta con ordini in coda: dopo il login vengono inviati.
7. L'operatore carica «+30»: la cassa vede la nuova disponibilità entro 5 secondi.
8. Un carico ricevuto via QR e poi dal server conta una volta sola.
9. L'admin cambia un prezzo: vale per i nuovi ordini, non per quelli confermati.

### Prove manuali

Una checklist in italiano copre installazione, avvio in modalità aereo, fotocamera offline, audio, blocco schermo, hotspot spento e riacceso e lettura del QR con luce forte. Durante lo sviluppo si esegue su iPhone tramite tunnel HTTPS, prima dell'evento sugli iPad definitivi.

## Fuori ambito

Non vanno implementati né predisposti con astrazioni:

- stampa, documenti fiscali, metodi di pagamento diversi dai contanti
- sconti e varianti strutturate dei prodotti
- schermo pubblico, più casse, più operatori, multi-tenant
- fondo cassa e confronto con il cassetto
- consegne parziali e prodotti consegnati direttamente dalla cassa
- modifica di un ordine confermato
- supporto offline per l'area admin

## Note

### Fasi

1. Setup, accessi, listino, avvio offline e prova di lettura QR in modalità aereo. Si chiude solo dopo la prova su iPhone reale.
2. Cassa in locale (ordini, numerazione, serate, scorte), più un ordine minimo che arriva all'operatore.
3. Sincronizzazione completa, schermata operatore, carichi e «in rifacimento».
4. QR nei due sensi.
5. Incasso, esportazioni, diagnostica e «Pronto per l'evento».
6. Accessibilità e documentazione.
7. Deploy vero in HTTPS e checklist sugli iPad definitivi, obbligatori prima dell'evento.

### Modo di lavorare

- Codice e commit in inglese, Conventional Commits concisi. Interfaccia e documentazione in italiano.
- Moduli TypeScript piccoli con named export.
- `CLAUDE.md` riporta comandi, architettura e principi. `README.md` riporta installazione, deploy su hosting PHP con HTTPS, creazione utenti e backup.
- Una fase non è finita se i test non passano. Ciò che non è stato verificato, in particolare su iPad, va dichiarato.
- Alla fine di ogni fase ci si ferma con un riepilogo e i passi per provarla.
- Se una scelta non è coperta, si prende la più semplice e la si segnala. Si chiede solo se cambia dati, soldi o flusso di lavoro.

### Ancora da definire, non bloccante

- Data dell'evento.
- iPad che verranno usati.
- Hosting e dominio, necessari per la fase 7.
- Foglietti con numeri unici o blocchi che ripartono: la numerazione regge entrambi.
