# Comanda

PWA offline-first per cassa e operatore di uno stand, con area admin. La spec completa è la issue #1.

## Comandi

Servono PHP 8.3+, Composer, Node 22.12+, MySQL 8 e Herd.

Prima installazione:

```sh
mysql -uroot -e "create database comanda; create database comanda_test; create database comanda_e2e"
cd backend
composer install
cp .env.example .env && php artisan key:generate   # poi controlla le credenziali DB_*
php artisan migrate
php artisan user:create cassa cashier              # ruoli: cashier, operator, admin; chiede la password
herd link comanda --secure                         # https://comanda.test
cd ../frontend
npm install && npx playwright install chromium webkit
npm run build
```

| Cosa | Dove | Comando |
| --- | --- | --- |
| Build continua, servita da Herd | `frontend/` | `npm run dev` |
| Build di produzione, con typecheck | `frontend/` | `npm run build` |
| Typecheck | `frontend/` | `npm run typecheck` |
| Aggiunta di un componente o blocco shadcn-vue | `frontend/` | `npx shadcn-vue@latest add <nome>` |
| Test client (Vitest) | `frontend/` | `npm test` |
| Test E2E (Playwright, database `comanda_e2e`) | `frontend/` | `npm run test:e2e` |
| Test API (Pest, database `comanda_test`) | `backend/` | `composer test` |
| Formattazione PHP | `backend/` | `vendor/bin/pint` |

Per provare l'app su iPhone con un tunnel HTTPS temporaneo, con la checklist e gli esiti: `docs/prova-iphone.md`.

Il service worker è attivo anche su https://comanda.test: dopo una build la pagina mostra ancora la versione vecchia finché non si tocca «Aggiorna ora».

## Architettura

- `backend/`: Laravel 13 con Sanctum in modalità SPA (cookie di sessione). Le route di ogni ruolo stanno nel suo gruppo in `routes/api.php`, protetto dal middleware `role`.
- `frontend/`: Vue 3, TypeScript strict, Vite, Tailwind CSS v4. La build finisce in `backend/public`, quindi frontend e API hanno sempre la stessa origine: non c'è un dev server Vite separato.
- `backend/routes/web.php` manda alla SPA ogni path tranne `api`, `sanctum`, `assets`, `icons` e i nomi di file mancanti, che rispondono 404. Il service worker ha le stesse esclusioni in `vite.config.ts`: vanno cambiate insieme.
- PWA: `vite.config.ts` definisce manifest e precache (tutto ciò che la build produce); `src/update.ts` registra il service worker e propone le nuove versioni; `src/install.ts` decide quando guidare all'aggiunta alla schermata Home e ricorda chi sceglie il browser. Le icone stanno in `frontend/public/icons/`. Un nuovo file nella root della build va aggiunto a `npm run clean`, a `backend/.gitignore` e, se serve alla pagina, al precache.
- Aggiornamenti: `frontend/public/sw-consent.js`, importato dal service worker, fa fallire l'installazione di una nuova versione finché l'utente non tocca «Aggiorna ora». Così non si attiva neanche chiudendo e riaprendo l'app. Il consenso è un Web Lock tenuto dalla pagina durante il tentativo: non resta salvato e non vale per versioni successive. Nella console del browser l'errore «Update not approved by the user» è quindi normale. Un browser senza Web Locks rifiuta ogni nuova versione.
- Versione rotta all'avvio: nessuno può toccare «Aggiorna ora», ma il browser cerca comunque una nuova versione a ogni apertura. Correggi l'errore e pubblica una build in cui `frontend/public/sw-consent.js` contiene solo `self.addEventListener('install', () => self.skipWaiting())`. Con la rete attiva si apre l'app, si aspetta qualche secondo, la si chiude del tutto e la si riapre. Vale per tutti i dispositivi, quindi non farlo durante il servizio se non serve. Nella build successiva ripristina il controllo. **Mai cancellare i dati del sito o eliminare l'app dalla schermata Home: si perderebbero gli ordini in coda.**
- Lettura QR: `src/qr-reader.ts` usa sempre `barcode-detector` (ZXing WebAssembly), mai il `BarcodeDetector` del browser, e prende il wasm dalla nostra origine: senza `locateFile` la libreria lo scaricherebbe da un CDN. `zxing-wasm` è una dipendenza di `barcode-detector` e non va aggiunta a `package.json`: le versioni devono coincidere. `src/qr-scanner.ts` accende e spegne la fotocamera, `src/camera-problem.ts` spiega gli errori. Chi importa il lettore va caricato su richiesta, come `/prova-qr` in `router.ts`.
- `/prova-qr` è una pagina di prova con dati inventati, aperta a tutti anche senza accesso, così il secondo schermo non richiede un altro utente. Il suo contenuto non è il formato dello scambio QR reale.
- Precache: un file oltre 2 MiB fa fallire la build (vite-plugin-pwa), e un test E2E confronta tutti i file prodotti, wasm compreso, con il precache.
- `frontend/src/session.ts` contiene utente, login e logout. L'ultimo utente è ricordato in `localStorage` e l'app si apre senza attendere il server: solo un 401 chiude la sessione, mai un errore di rete o del server. `router.ts` porta ogni ruolo alla propria area; `api.ts` è l'unico punto che parla con il server e recupera da solo un token CSRF scaduto.
- Listino: `src/price-list.ts` (dati e salvataggi) e `src/components/PriceListEditor.vue`; sul server `PriceListController`. È solo online, e si ricarica da solo ogni 15 secondi per la giacenza; «Ultimo aggiornamento» dice a quando risale. Ogni modifica risponde con il listino intero e invia solo i campi cambiati, così due dispositivi admin non si sovrascrivono. L'ordine si invia come elenco completo di id: se nel frattempo il listino è cambiato, il server risponde 409.
- Modifica senza risposta (rete assente, timeout, 5xx): il server potrebbe averla salvata. Il modulo reinvia i campi già inviati anche se tornano al valore di prima, una creazione ricarica prima il listino e, se trova quel nome tra gli elementi nuovi, non lo modifica mai (può essere di un altro admin), e il listino resta segnalato come incerto e bloccato finché non si ricarica. Mai mostrare «Salvato» o un prezzo come sicuro in questo stato.
- Operazioni: una sola forma (`id`, `type`, `author`, `device`, `at`, `data`), salvata, messa in coda e inviata senza modifiche. L'`id` di `evening.open` è l'id della serata, quello di `order.create` è l'id dell'ordine. Le regole di validità stanno in `src/operations.ts` e `App\Sync\Operation` e devono coincidere: il client controlla prima di salvare, così il server non rifiuta mai un ordine pagato. Un nuovo tipo va aggiunto in entrambi, in `App\Enums\OperationType`, nelle due unioni e in `shared/`.
- Unione: `src/merge.ts` (funzioni pure) e `App\Sync\OperationIntake`. Ogni operazione riempie la propria parte del record di una serata o di un ordine, quindi l'ordine di arrivo non conta e ciò che arriva prima aspetta nel record. Un ordine senza `create` (sul server, senza `number`) non è ancora arrivato; una serata senza `open` è provvisoria. I casi in `shared/merge-cases.json` e `shared/malformed-operations.json` sono letti da Pest e Vitest.
- Stesso id, contenuto diverso: il server conferma, tiene l'originale e registra un'anomalia; sui dispositivi vince la versione del server. Il confronto ignora il nome del cliente e la nota. Le anomalie stanno in `anomalies`, senza nomi né note. Nome e nota, che può contenere dati personali, stanno solo in `orders` e `sync_log` sul server, e in `orders`, `queue` e `refused` sul dispositivo: mai nei log né negli errori, perciò `OperationIntake` non registra né rilancia mai l'errore originale del database, che cita i valori.
- Errori del database in `OperationIntake`: ogni operazione ha un savepoint. Se dopo un errore il ritorno al savepoint riesce, la transazione è ancora viva e si va avanti con le altre operazioni; se fallisce, MySQL ha annullato tutto e deve fallire l'intera richiesta. Quell'errore non va mai catturato: si confermerebbero ordini non salvati. Non catturare errori del database dentro `SyncLog::write()` in altro modo.
- Comandi locali: `openEvening` e `confirmOrder` in `src/local-store.ts` salvano dati, numero e coda in una transazione. L'id dell'ordine nasce con il carrello, quindi confermare due volte crea un solo ordine. Dopo ogni comando la schermata chiama `sync.now()`. Se il salvataggio non risponde, la schermata resta bloccata e lo dice, perché nessuno sa se l'ordine è salvato.
- Carrello (`src/cart.ts`): segue il listino. Se un prodotto cambia prezzo o nome, o non è più in vendita, `followPriceList` aggiorna le righe e `OrderEntry.vue` mette «Prima leggi l'avviso» al posto di «Conferma ordine» finché la cassa non tocca «Ho visto»: così l'importo confermato è sempre quello visto, anche se la modifica arriva nell'istante del tocco. Griglia e carrello leggono lo stesso listino, da un'unica `useLive`. Durante un salvataggio il carrello non cambia. Una riga portata a zero resta al suo posto fino al prossimo tocco sulla griglia, e non finisce nell'ordine.
- «Ho visto» (`CartChanges.vue`): vale solo per le modifiche rimaste sullo schermo almeno 700 ms, passate una per una, mai per «tutte». Ogni tocco sull'avviso prima di allora fa ripartire i 700 ms. L'avviso sta fuori dal carrello, con il pulsante a sinistra: + e − sono sempre a destra, quindi non compare mai sotto un dito che li sta usando.
- Righe nascoste: iPadOS non mostra la barra di scorrimento, quindi ogni elenco che scorre nella cassa dice quante righe sono sopra o sotto (`src/hidden-rows.ts`, `HiddenRows.vue`).
- Niente si muove tra tocco e click: uscire da un campo non deve cambiare la disposizione, altrimenti il primo tocco su «Conferma ordine» va perso. Per questo il campo «Altro» resta aperto e occupa lo stesso spazio delle banconote, e `keyboard-area.ts` aspetta che il dito si alzi.
- `AreaLayout` con `fill` (cassa e operatore): da `lg` in su la pagina è alta quanto lo schermo e scorrono solo prodotti e carrello, o le colonne degli ordini. Ogni contenitore che scorre è `relative`: i testi `sr-only` sono posizionati e altrimenti allungherebbero la pagina, portando il carrello fuori dallo schermo. Se il carrello non ci sta (schermo basso, testo ingrandito) scorre `main`.
- Nota: campo facoltativo `note` di `order.create`, che **manca** se non c'è, mai vuoto o null: così gli ordini nati prima delle note restano identici. Un'app precedente scarta la nota quando riceve l'ordine; per questo la versione 4 del database locale mette un cursore sconosciuto al server, che fa riscaricare tutto con la ricostruzione del 409.
- Giacenza: somma di movimenti che si aggiungono soltanto, mai un contatore. `App\Sync\Stock` (tabella `stock_movements`) e `src/stock.ts` (tabella `movements`) la calcolano allo stesso modo sui casi di `shared/stock-cases.json`. Ogni ordine produce un movimento per prodotto, anche se il prodotto è su più righe, con id UUID v5 (spazio dei nomi: id dell'ordine; nome: `sale:<id prodotto>`). Rientri e compensazioni (#16) seguono la stessa regola con un altro prefisso: sul client basta estendere `movementsOf`, e `apply` in `local-store.ts` sostituisce i movimenti quando cambia il record dell'ordine.
- Quantità iniziale (`initial_quantity`, null = illimitata) e soglia: campi del prodotto, che arrivano ai dispositivi nella voce `product` già esistente. Un'app precedente li ignora senza bloccarsi, e la versione 5 del database locale li fa riscaricare. Sul server ogni modifica aggiunge un movimento `initial` con la differenza, quindi la loro somma è sempre `initial_quantity ?? 0`: si scrive solo con `Stock::changeInitial`. **Tutte le vendite contano, anche quelle fatte con scorta illimitata**: così il risultato non dipende da quando l'admin mette il limite. Mentre l'admin scrive, `explainStock` in `src/price-list.ts` dice quanti pezzi restano e che cosa scrivere se quelli contati sono i pezzi rimasti. «Già venduti» (`sold` nel listino admin) è la somma dei soli movimenti `sale`, quindi i carichi non lo cambiano; chi aggiunge i rientri (#16) decide in `Stock::sold` se sottrarli.
- Vendita oltre la giacenza: il server la accetta e registra l'anomalia `stock-below-zero`. Alla cassa la disponibilità è decisa solo da `availability` in `src/stock.ts`, che conta anche il carrello; un prodotto `sold_out` vale come finito anche se la giacenza è positiva, uno `reworking` resta vendibile finché ci sono pezzi. «Sotto soglia» vuol dire strettamente meno della soglia. `ForceSale.vue` chiede conferma una volta per prodotto e per ordine, anche alla conferma se nel frattempo un altro dispositivo ha venduto gli ultimi pezzi; i suoi pulsanti restano spenti per 500 ms, perché compare sotto un dito che sta toccando, e di nuovo ogni volta che cambiano i prodotti di cui chiede.
- Carichi e stati del prodotto: `stock.movement` (`kind` `load` o `correction`) e `product.status` (`available`, `reworking` con `expected` facoltativo, `sold_out`), solo dell'operatore. Un carico rimette il prodotto disponibile, quindi carichi e stati condividono **una sola sequenza per prodotto**: vale la più alta, a parità come per `order.status`. Così uno stato vecchio arrivato tardi non copre un carico più recente. Le correzioni e i movimenti dell'admin non hanno sequenza e non cambiano lo stato. Sul server lo stato vincente sta in `product_states`, sul client in `productStates`.
- Correzione di un carico: movimento negativo con `corrects` (id del carico), mai una modifica. L'operatore scrive quanti erano davvero; `correctLoad(id, from, to)` non fa nulla se il carico non vale più `from`. Due operatori offline che correggono lo stesso carico tolgono i pezzi due volte.
- Scorta illimitata: i carichi si registrano e contano se poi l'admin mette un limite; alla cassa si vede solo lo stato. `loaded` nel listino admin è la somma di carichi e correzioni, e `explainStock` ne tiene conto. Le operazioni su prodotti disattivati o sconosciuti si accettano sempre.
- Finestra «Scorte» (`StockDialog.vue`, `ProductStock.vue`, `CorrectLoad.vue`): dopo un carico i pulsanti restano spenti per 1 secondo, così un doppio tocco su +10 non carica 20. Le finestre non si chiudono toccando fuori: quel tocco può essere il secondo dato sulla finestra appena chiusa.
- Avvisi alla cassa: `StockNews.vue` ha altezza fissa e resta in evidenza 10 secondi; l'etichetta sul bordo del prodotto (`ProductGrid.vue`) è fuori dal flusso. Nessuno dei due sposta la griglia.
- Barra di stato (`SyncStatusBar.vue`): alta uguale in ogni stato, altrimenti i prodotti si sposterebbero sotto il dito. Le spiegazioni, le operazioni rifiutate e «Accedi di nuovo» stanno nella finestra aperta da «Cosa fare?»: non aggiungere righe alla barra.
- `StockLabel.vue` ha una larghezza fissa e il testo ci sta sempre: i numeri lunghi perdono «pz» e, sotto soglia, sono più piccoli. Così la griglia non si muove quando la giacenza cambia.
- Ordine aperto: lo decide solo `isOpen` in `src/open-orders.ts`: non consegnato, di qualunque serata. L'annullamento (#16) va aggiunto lì e in `flagSameNumber` di `OperationIntake`, che registra `duplicate-number` solo se entrambi gli ordini sono aperti.
- Resto (`src/change.ts`, `ChangeCalculator.vue`): vive solo nella schermata, mai nel database locale né nelle richieste. Si azzera con «Nuovo ordine» o svuotando il carrello, anche se l'importo scritto non è valido: `ChangeCalculator` ha come `key` l'id dell'ordine.
- Tastiera a schermo: su iOS copre la pagina senza rimpicciolirla. `src/keyboard-area.ts` legge `visualViewport` e il carrello si sposta nella parte libera, con nome, nota, totale e conferma.
- Stato di preparazione: operazione `order.status` (`new`, `preparing`, `ready`, `delivered`) con una sequenza per ordine, cioè la più alta nota più uno. Vale la sequenza più alta; a parità, prima l'orario più recente e poi l'id maggiore, uguale in `highest` (`merge.ts`) e `changeStatus` (`OperationIntake`). Un ordine senza `order.status` è nuovo. La generazione del subentro (#19) andrà confrontata prima della sequenza, in entrambi.
- Comandi dell'operatore: `moveOrder(id, from, to)` non fa nulla se l'ordine non è più nello stato `from` mostrato dallo schermo, quindi due tocchi non saltano uno stato. L'ultima azione di questo dispositivo sta in `meta.lastMove`, resta dopo un riavvio e si annulla una volta sola, con una sequenza più alta; non è più offerta se un altro dispositivo ha mosso lo stesso ordine.
- Schermata operatore (`OrderBoard.vue`): mostra gli ordini aperti di tutte le serate. Da `lg` in su tre colonne affiancate, sotto una lista per volta; i consegnati stanno a parte, dal più recente, 30 per volta. «Da preparare» conta nuovi e in preparazione. Se gli ordini si spostano, `src/steady.ts` spegne solo i pulsanti di quelli finiti dove prima ce n'era un altro, misurando le posizioni sullo schermo: 350 ms dopo un tocco dell'operatore, 600 ms se a spostarli è la sincronizzazione, più 250 ms per ogni tocco dato troppo presto. Tutti gli altri rispondono subito.
- Ordini arrivati fuori dallo schermo (`src/unseen.ts`): «1 arrivato» nella colonna «Nuovi», o «+1» nel pulsante se la colonna non si vede, finché la scheda non entra nello schermo. Non si ricorda dopo un riavvio e non vale per la prima ricezione di un dispositivo vuoto, anche se occupa più pagine. Il segnale sonoro è del #12.
- Salvataggio di uno stato: oltre 4 secondi la schermata dice «Sto ancora salvando», senza affermare se è salvato. Se il database locale non si apre, `StorageProblem.vue` lo spiega nella pagina.
- Tempo di attesa (`waitingTime` in `src/preparation.ts`): parte dall'ora della cassa; se è successiva alla ricezione o la precede di oltre 3 ore, l'orologio è ritenuto sbagliato e si parte dalla ricezione.
- «Aggiorna ora»: nelle aree sta nell'intestazione al posto del nome utente (`UpdateButton.vue`), così non sposta nulla sotto il dito; nelle altre pagine è `UpdateProposal.vue`. Lo stato è unico, creato in `App.vue`.
- Sincronizzazione, server: `POST /api/sync` (`SyncController`, solo cassa e operatore) riceve `cursor`, `operations` (al massimo 100) e il loro `role`, e restituisce `accepted`, `refused` con il motivo, `entries` dopo il cursore, il nuovo `cursor` e `more` se ci sono altre pagine. Un'operazione in nessuna delle due liste non è stata salvata per un errore del server e va reinviata. Se `role` non è quello della sessione risponde 403 senza guardare nulla.
- Coda: solo la risposta del server toglie un'operazione da `queue`. Le rifiutate passano in `refused`, mai cancellate. Si inviano a blocchi di 50 e solo quelle del ruolo collegato. Le conferme valgono anche se la pagina di novità non è comprensibile. L'operatore genera `order.received` nella stessa transazione che salva l'ultima pagina.
- Novità della sincronizzazione: stanno nel registro `sync_log`; il cursore è l'id della riga.
- Registro e lock: si scrive nel registro **solo** con `App\Sync\SyncLog::write()`, nella stessa transazione della modifica. Prende per prima cosa il lock sull'unica riga di `sync_state` e lo tiene fino al commit: senza, un id più basso potrebbe diventare visibile dopo uno più alto e un client lo salterebbe. Chi modifica categorie o prodotti senza passare di lì (Tinker, SQL, seeder) non avvisa gli iPad. Ogni voce contiene l'elemento intero.
- Cursore sconosciuto al registro: `POST /api/sync` risponde 409 se la voce esatta del cursore non c'è, per esempio dopo un backup ripristinato. Conta sul fatto che **le voci di `sync_log` non si cancellano mai**. Il client riparte dal cursore zero e, solo quando ha tutto, sostituisce listino e cursore in una transazione. Serate e ordini non si tolgono mai: quelli del proprio ruolo che il server ha perso tornano in coda. Se il server non ha più nemmeno il listino, il client tiene il vecchio e segnala il problema, ma reinvia comunque gli ordini.
- Limiti, per la #25: se dopo il ripristino il registro ricresce e riusa lo stesso id, il 409 non arriva e il dispositivo salta le voci intermedie. Quindi, dopo un ripristino, prima di riaprire il server va portato l'`AUTO_INCREMENT` di `sync_log` oltre ogni cursore già distribuito. Finché il 409 non arriva, nemmeno gli ordini persi vengono reinviati. La #25, che svuota il registro, deve cambiare epoca e non far ripartire gli id.
- I test in `backend/tests/Committed` usano più connessioni o cambiano lo schema, quindi girano senza la transazione di `RefreshDatabase`.
- Sincronizzazione, client: `src/sync.ts` è il motore (trasporto, archivio, orologio e turno tra schede iniettati), `src/foreground.ts` lo accende solo con l'app visibile e un utente cassa o operatore, `src/sync-page.ts` valida le risposte con `zod/mini`, `src/tab-lock.ts` fa sincronizzare una scheda per volta. Un turno mai restituito da una scheda congelata viene tolto dopo 30 secondi, che devono restare più del limite di 10 secondi di un tentativo.
- Una risposta non valida, anche solo per un tipo di voce sconosciuto, non salva nulla e non sposta il cursore: saltarla la perderebbe per sempre. Per questo il client manda in `types` i tipi di operazione che conosce, e `SyncLog::after` non gli invia gli altri; senza `types` valgono i quattro di `OperationType::FIRST`, che non va mai esteso. Chi aggiunge un tipo di operazione aggiunge anche una versione del database locale che mette un cursore sconosciuto al server, come la 6: dopo l'aggiornamento il dispositivo riscarica tutto, comprese le voci che gli erano state taciute. Un nuovo tipo di **voce** (non di operazione) blocca invece i dispositivi non aggiornati, che lo segnalano e cercano una volta un aggiornamento, sempre da approvare: non pubblicarlo durante il servizio.
- Database locale: `src/local-store.ts` (Dexie). Pagina e cursore si salvano in una sola transazione, e solo se il cursore è ancora quello della richiesta. Lo schema di una versione già pubblicata non si modifica: si aggiunge un nuovo `version()`. Le schermate leggono con `useLive()` (`src/live.ts`), che si aggiorna da solo, anche dalle altre schede. `src/on-sale.ts` decide cosa è in vendita.
- Un 401 o 403 durante la sincronizzazione non chiude la sessione e non cancella nulla: la barra di stato propone «Cosa fare?» e poi «Accedi di nuovo», che chiede conferma al server con `session.check()`. Se un'altra scheda entra o esce, questa la segue (`session.follow()`).
- I test E2E di `sync.spec.ts`, `orders.spec.ts`, `cart.spec.ts`, `stock.spec.ts`, `loads.spec.ts` e `preparation.spec.ts` girano in un progetto Playwright a parte, dopo gli altri, perché modificano il listino. `evening.spec.ts` apre prima la serata in cui lavorano. `webkit.spec.ts` prova un ordine offline nel motore degli iPad. Girano in parallelo sullo stesso server: servono nomi di prodotti e clienti unici. Lo schermo è quello di un iPad orizzontale (1080×810). Chi apre altri dispositivi (`openAdmin`, `openOperator`) li chiude con `test.afterEach(closeOtherDevices)`: Playwright li lascia aperti e continuerebbero a sincronizzarsi, rallentando tutti i test. Il server E2E risponde a una richiesta per volta: perciò usa `BCRYPT_ROUNDS=4`, come Pest. In WebKit `page.route` non vede le richieste di una pagina controllata dal service worker. `e2e/kitchen.ts` apre un operatore con un server finto e ordini propri, per le prove in cui gli ordini degli altri test darebbero fastidio. Prima di andare offline si aspetta `readyOffline` (`e2e/offline.ts`), che segue gli eventi del service worker. Se la porta 8123 è occupata: `E2E_PORT=8124 npm run test:e2e`.
- Prodotti e categorie non si eliminano: si disattivano. Gli id dei prodotti finiscono nei QR degli ordini, quindi restano interi brevi e non si riusano mai. I nomi sono unici, così un salvataggio ripetuto dopo una risposta persa non crea doppioni.
- Prezzi: `src/money.ts` converte il testo in centesimi interi e viceversa, senza passare dai decimali.
- `AdminView` si carica su richiesta, come `/prova-qr`, per non pesare su cassa e operatore.
- `frontend/src/components/ui/`: componenti shadcn-vue, copiati nel repo e modificabili. Tema e colori stanno in `src/style.css`, la configurazione della CLI in `components.json`.
- I test stanno sui tre punti di prova della spec: API HTTP, logica client con trasporto finto, app completa.

## Principi non negoziabili

1. **Local-first.** Cassa e operatore leggono e scrivono solo sul database locale. Nessuna loro azione attende il server.
2. **Un ordine pagato non si perde mai.** Il server non rifiuta un ordine valido per motivi di business: lo salva e segnala l'anomalia.
3. **Idempotenza.** Ogni ordine e ogni operazione ha un UUID generato dal client. Invii ripetuti producono un solo effetto.
4. **Autori definiti.** Solo la cassa crea, annulla e verifica ordini, e apre o chiude serate. Solo l'operatore modifica lo stato di preparazione e lo stato dei prodotti. Solo l'admin modifica il listino. Le scorte sono movimenti che si sommano.
5. **Soldi in centesimi interi.** Nome e prezzo del prodotto sono copiati nella riga d'ordine alla conferma.
6. **Stato della rete sempre visibile**, basato sull'esito reale delle sincronizzazioni e non su `navigator.onLine`.

## Convenzioni

- Codice e commit in inglese, Conventional Commits concisi. Interfaccia e documentazione in italiano.
- Moduli TypeScript piccoli con named export. Dipendenze al minimo.
- L'interfaccia parte dai componenti e dai [blocchi](https://www.shadcn-vue.com/blocks) di shadcn-vue. Di un blocco si tiene solo ciò che serve: via dati finti, voci inventate, file e dipendenze inutilizzati.
- Dopo ogni `add`, adegua il sorgente in `components/ui/` e non i singoli usi: tocco di almeno 48×48 px, testi grandi, focus ben visibile. Non sovrascrivere i componenti già adattati. Le animazioni (`animate-in`…) vengono da `tw-animate-css`; `style.css` le spegne con `prefers-reduced-motion`.
- Eccezione voluta ai 48 px della spec, solo per l'area admin: senza tocco i controlli hanno le dimensioni standard di shadcn. Le dà la variante `compact:` definita in `style.css`, attiva in tutta la pagina, finestre di dialogo comprese, quando contiene un elemento con `data-area="admin"` e nessun puntatore è `coarse`. Un componente nuovo parte da 48 px e aggiunge le misure `compact:`. Cassa, operatore e login restano sempre grandi.
- Solo tema chiaro. Nessun font o risorsa da CDN.
- Niente Livewire, Inertia, rendering lato server o WebSocket.

## Agent skills

### Issue tracker

Issues and specs live in GitHub Issues on `Toms15/comanda`; the main spec is issue #1, its tickets are sub-issues. See `docs/agents/issue-tracker.md`.

### Triage labels

The five default labels: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.
