# Provare l'app su iPhone

L'app si installa e si apre offline solo se servita in HTTPS con un certificato valido. Quello di `comanda.test` vale solo sul Mac: per l'iPhone serve un tunnel temporaneo. Serve iOS 16.4 o successivo.

Il tunnel rende l'app di sviluppo, con il suo database e i suoi account, raggiungibile da chiunque abbia l'indirizzo. Tienilo aperto solo per la prova.

## 1. Preparare il Mac

Installa `cloudflared` (una volta sola):

```sh
brew install cloudflared
```

Salva una copia della configurazione, da ripristinare alla fine:

```sh
cp -n backend/.env backend/.env.backup
```

Se `backend/.env.backup` esiste già, `-n` non lo sovrascrive: una prova precedente non è stata chiusa. Esegui prima il ripristino del passo 4.

Poi, in `backend/.env`, imposta queste righe, modificando quelle già presenti:

```sh
SANCTUM_STATEFUL_DOMAINS=comanda.test,*.trycloudflare.com
APP_DEBUG=false
```

- `SANCTUM_STATEFUL_DOMAINS` elenca gli indirizzi da cui si può accedere. L'indirizzo del tunnel cambia ogni volta, quindi si usa `*`. Senza questa riga il login risponde «Da questo indirizzo non si può accedere».
- `APP_DEBUG=false` evita di mostrare a estranei i dettagli degli errori.

Poi applica la configurazione e crea la build di produzione:

```sh
cd backend && php artisan config:clear
cd ../frontend && npm run build
```

## 2. Aprire il tunnel

```sh
cloudflared tunnel --url https://comanda.test --http-host-header comanda.test --no-tls-verify
```

`--http-host-header` fa trovare a Herd il sito giusto. `--no-tls-verify` riguarda solo il tratto interno al Mac, dove il certificato è quello locale. Il comando stampa un indirizzo `https://….trycloudflare.com`: lascialo in esecuzione.

## 3. Checklist

Un'unica sessione copre l'app offline (#3) e la lettura dei QR (#4). Servono l'iPhone e il Mac come secondo schermo. Segui l'ordine e scrivi l'esito: «sì», oppure che cosa è successo.

Data: ________ iPhone: ________ iOS: ________

### Installazione e avvio offline

| | Prova | Risultato atteso | Esito |
| --- | --- | --- | --- |
| 1 | Apri l'indirizzo in **Safari** su iPhone | Compare la guida all'installazione | |
| 2 | Segui la guida: **Condividi**, poi **Aggiungi alla schermata Home** | Compare l'icona di Comanda | |
| 3 | Apri **Comanda** dall'icona e accedi **da lì**: l'app installata non vede l'accesso fatto in Safari. Aspetta una decina di secondi | Si apre l'area dell'utente | |
| 4 | Chiudi l'app dal selettore, attiva la modalità aereo (Wi-Fi spento) e riaprila | Si apre subito nell'area dell'utente, senza login | |
| 5 | Tocca «Esci» in modalità aereo | Un messaggio dice che il server non risponde; l'utente resta dentro | |
| 6 | Ruota l'iPhone in orizzontale | Notch e barra in basso non coprono testi o pulsanti | |

iOS può ignorare l'orientamento orizzontale del manifest: in quel caso si gira il dispositivo a mano.

### Lettura QR in modalità aereo

Sul Mac apri `https://comanda.test/prova-qr` e scegli **Mostra**. Se compare «È disponibile una nuova versione», tocca prima «Aggiorna ora». La misura proposta è un ordine grande ma realistico.

| | Prova | Risultato atteso | Esito |
| --- | --- | --- | --- |
| 7 | iPhone ancora in modalità aereo, app chiusa e riaperta: tocca **Prova lettura QR**, poi **Avvia fotocamera** e **Consenti** | Si vede l'immagine della fotocamera posteriore | |
| 8 | Inquadra il QR sul Mac | «Misura 4 letta: contenuto identico» | |
| 9 | Tocca **Leggi un altro QR**, copri l'obiettivo e porta l'app in secondo piano, poi torna | Fuori dall'app la spia della fotocamera è spenta; al ritorno l'immagine riparte | |
| 10 | Con la fotocamera accesa tocca **Torna all'app** | La spia della fotocamera si spegne | |

**Prove 7 e 8 riuscite in modalità aereo: sì / no.** Senza questo esito la issue #4 resta aperta.

### Richieste ripetute del permesso

Nelle app installate iOS può chiedere di nuovo il permesso della fotocamera ([bug WebKit 280394](https://bugs.webkit.org/show_bug.cgi?id=280394)). Qui la fotocamera si riaccende a ogni lettura: se la richiesta torna ogni volta, la issue #20 dovrà tenerla accesa tra una lettura e l'altra. Scegli sempre **Consenti**.

**Esito riferito il 28/12/2026 (issue #4):** sull'iPhone usato per la prova, iOS chiede il permesso della fotocamera solo la prima volta.

| Quando | iOS chiede di nuovo il permesso? (sì / no) | Note |
| --- | --- | --- |
| A ogni **Leggi un altro QR**, senza uscire dalla pagina | | |
| Dopo **Torna all'app** e di nuovo **Prova lettura QR** | | |
| Dopo aver bloccato e sbloccato lo schermo con la fotocamera accesa | | |
| Dopo aver chiuso l'app dal selettore e averla riaperta | | |

Dopo il blocco dello schermo l'immagine riparte da sola? ________

### Misura massima leggibile

**Esito riferito il 28/12/2026 (issue #4):** sull'iPhone usato per la prova, la misura 4 (8 prodotti, 1250 byte) si legge subito. Per le misure da 5 a 8 non c'è un esito, quindi il massimo resta da stabilire.

Per ogni misura, dalla 4 in su, leggi il QR 5 volte con **Leggi un altro QR**, allontanando ogni volta l'iPhone. Una misura è affidabile se riesce 5 volte su 5, ciascuna entro 3 secondi. Se la 4 non lo è, scendi. Per i tempi vale quello mostrato dall'app.

Schermo usato: ________ Lato del QR in cm: ________ Luce: ________

| Misura | Prodotti | Byte | Versione QR | Letture riuscite su 5 | Tempo peggiore |
| --- | --- | --- | --- | --- | --- |
| 1 | 1 | 552 | 18 | | |
| 2 | 3 | 747 | 22 | | |
| 3 | 5 | 951 | 25 | | |
| 4 (ordine realistico) | 8 | 1250 | 29 | | |
| 5 | 10 | 1447 | 31 | | |
| 6 | 12 | 1647 | 34 | | |
| 7 | 15 | 1952 | 37 | | |
| 8 | 18 | 2247 | 40 | | |

**Dimensione massima leggibile in modo affidabile su iPhone reale: ________ byte (misura ____).** Serve alla issue #20 per decidere quando dividere un ordine in più QR.

Il valore misurato dal software **non** è quello dell'iPhone. In Chromium, con una fotocamera simulata a 1280×720 e un'immagine perfetta, si legge anche la misura 8 (2247 byte) con 2 pixel per modulo. Mancano messa a fuoco, riflessi, mano che si muove e trama dello schermo, che sull'iPhone abbassano il limite. L'iPad mostra il QR più piccolo del Mac: la prova va ripetuta sugli iPad definitivi.

### Permesso negato

| | Prova | Risultato atteso | Esito |
| --- | --- | --- | --- |
| 11 | Nell'app installata: chiudila e riaprila, avvia la fotocamera e scegli **Non consentire**. Se iOS non lo chiede più, scegli «Non consentire» in Impostazioni → App → Safari → Fotocamera | Compaiono le istruzioni per l'app installata | |
| 12 | Segui le istruzioni alla lettera | La fotocamera riparte. Se un passaggio non corrisponde, scrivi qui quello giusto | |
| 13 | Togli la modalità aereo. In Safari apri `/prova-qr` sull'indirizzo del tunnel (nella guida tocca «Continua nel browser») e nega il permesso | Compaiono le istruzioni per Safari | |
| 14 | Segui le istruzioni alla lettera | La fotocamera riparte. Se un passaggio non corrisponde, scrivi qui quello giusto | |

I nomi delle voci sono quelli del [manuale Apple](https://support.apple.com/it-it/guide/iphone/iphb01fc3c85/ios), che però descrive solo Safari e non l'app installata. Nulla è stato verificato su un dispositivo: le prove 12 e 14 servono a questo.

### Aggiornamento con consenso

| | Prova | Risultato atteso | Esito |
| --- | --- | --- | --- |
| 15 | Con la rete attiva cambia un testo, esegui `npm run build`, poi metti l'app in secondo piano e riaprila | Compare «È disponibile una nuova versione» e nulla cambia | |
| 16 | Senza toccare «Aggiorna ora», chiudi l'app dal selettore e riaprila | Si apre la versione vecchia e la proposta ricompare | |
| 17 | Tocca «Aggiorna ora» in modalità aereo | Un messaggio dice di controllare la connessione; la versione vecchia continua a funzionare | |
| 18 | Con la rete attiva tocca «Aggiorna ora» | L'app si ricarica con il testo nuovo | |
| 19 | Chiudi l'app, attiva la modalità aereo, riaprila e leggi un QR | L'app aggiornata funziona offline, lettore compreso | |

La versione non cambia mai da sola, neanche se chiudi del tutto l'app e la riapri. Dopo la prova annulla la modifica al testo ed esegui di nuovo `npm run build`.

### Suono e schermo acceso (#12)

Nell'app installata, con l'utente operatore e una serata aperta. Per creare gli ordini usa la cassa sul Mac. Prima imposta Blocco automatico a 30 secondi (iPhone) o 2 minuti (iPad).

iPhone o iPad: ________ Versione: ________

| | Prova | Risultato atteso | Esito |
| --- | --- | --- | --- |
| 20 | Tocca **Inizia servizio** | Si sente il suono e compare «Suono attivo» | |
| 21 | Conferma un ordine alla cassa, poi tre di seguito | Un suono per il primo, uno o due per gli altri; cornice e «Nuovo» su ogni scheda | |
| 22 | Attiva la modalità silenziosa e conferma un ordine | Si sente lo stesso. Se no, scrivilo | |
| 23 | Non toccare lo schermo per il doppio del tempo impostato | Resta acceso da iOS/iPadOS 18.4. Prima può spegnersi: segui «Se si spegne lo stesso» nella finestra «Servizio» | |
| 24 | Blocca lo schermo, conferma un ordine, aspetta un minuto e sblocca | L'ordine si nota entro pochi secondi. Il suono torna da solo, oppure si legge «Suono fermo» e riparte al primo tocco | |
| 25 | Passa a un'altra app con un video, poi torna e conferma un ordine | Come sopra. «Suono attivo» senza suono è un errore | |
| 26 | Ricevi una chiamata, chiudila e conferma un ordine | Come sopra | |
| 27 | Dopo la prova 24 ripeti la 23 | Lo schermo resta acceso anche dopo il ritorno | |
| 28 | Chiudi l'app dal selettore e riaprila | Si legge «Inizia servizio, Suono spento» | |
| 29 | Accedi come cassa con la serata aperta, tocca un prodotto e ripeti la 23 | Lo schermo resta acceso, senza passaggi in più | |
| 30 | Se dopo la 24, la 25 o la 26 si legge «Suono attivo» ma non si sente nulla: tocca **In servizio**, poi **Prova il suono** | Il suono torna. Scrivi dopo quale prova è successo: l'app non può accorgersene da sola | |
| 31 | Attiva Risparmio energetico e aspetta qualche secondo | Lo schermo resta acceso, oppure compare «Schermo: leggi qui» anche senza toccare nulla | |

Alla fine rimetti Blocco automatico com'era.

### Subentro (#19)

Servono due iPad, A e B, con l'app installata e l'utente cassa. Comincia con A e una serata aperta.

| | Prova | Risultato atteso | Esito |
| --- | --- | --- | --- |
| 32 | Metti A in modalità aereo, conferma un ordine e comincia il successivo senza confermarlo. Accedi con B | B dice che la cassa è già attiva e da quanto A non si sente | |
| 33 | Su B tocca **Usa questo dispositivo…**, poi **Subentra** | B riceve i dati e propone il numero dopo l'ultimo arrivato al server | |
| 34 | Togli la modalità aereo ad A | A dice che è stato sostituito, mostra l'ordine non confermato e invia quello in coda, che compare su B | |
| 35 | Chiudi e riapri A, poi tocca **Torna a lavorare qui…** | A riprende il posto e B risulta sostituito | |
| 36 | Con l'utente operatore e «Suono attivo» su A, subentra con B e conferma un ordine | Suona solo B; lo schermo di A si può spegnere | |

### Ordine con il QR (#20)

Servono due dispositivi con l'app installata: A con l'utente cassa e una serata aperta, B con l'utente operatore. Ripeti la 38 con gli iPad definitivi e la luce dello stand.

A: ________ B: ________ Luce: ________

| | Prova | Risultato atteso | Esito |
| --- | --- | --- | --- |
| 37 | Chiudi l'app su B e conferma un ordine su A | Entro 15 secondi in alto compare «Mostra QR», senza spostare i prodotti | |
| 38 | Metti A e B in modalità aereo e riapri B. Su A conferma un ordine con 8 prodotti, nome e nota con accenti ed emoji, poi tocca **Mostra QR**. Su B tocca **Scansiona QR** e inquadralo | Si legge in pochi secondi: «Importato», con numero, nome e nota giusti. La spia della fotocamera si spegne | |
| 39 | Conferma altri due ordini. Su A tocca **Mostra QR** in alto e poi **Fatto, prossimo ordine**; su B **Scansiona il prossimo** | Gli ordini passano uno dopo l'altro. Su A diventano «QR mostrato» e in alto resta «N senza conferma», che sparisce quando B torna in rete | |
| 40 | Rileggi uno di questi QR, poi inquadra un QR qualsiasi, per esempio di una confezione | «Già presente», poi «Non è un QR della cassa» | |
| 41 | Se il listino lo permette, fai un ordine con oltre 20 prodotti diversi e leggi tutti i suoi QR | B dice quali mancano e salva solo alla fine | |
| 42 | Su B tocca **Inizia** su un ordine letto. Togli la modalità aereo prima a B, poi ad A | Su A c'è un solo ordine, «In preparazione» e «Ricevuto dall'operatore» | |
| 43 | Ripeti la 38 e la 42 collegando prima A, poi B | Come sopra | |
| 44 | Su B apri **Scansiona QR**, passa a un'altra app e torna; poi tocca **Chiudi** | Fuori dall'app la spia è spenta, al ritorno l'immagine riparte, alla chiusura si spegne | |

### Annullamenti e scorte con il QR (#21)

Con gli stessi dispositivi: A cassa con una serata aperta, B operatore. Nel listino serve un prodotto con quantità limitata.

| | Prova | Risultato atteso | Esito |
| --- | --- | --- | --- |
| 45 | Con la rete, conferma un ordine su A e tocca **Inizia** su B. Metti A e B in modalità aereo. Su A annulla l'ordine scrivendo un motivo, poi tocca **Mostra QR**; su B **Scansiona QR** e inquadralo | Il QR di A è intitolato «Annullamento». B dice «Ordine annullato. Smetti di prepararlo», e la scheda mostra il motivo finché non tocchi **Ho visto** | |
| 46 | Ancora senza rete, su A conferma un ordine, non farlo leggere, annullalo e fai leggere il QR di annullamento | B mostra numero e nome e dice che l'ordine non è ancora arrivato. Se chiudi senza toccare **Ho visto**, resta l'avviso rosso, anche riaprendo l'app | |
| 47 | Su B apri **Scorte**, carica 20 pezzi di un prodotto e segna «Esaurito» un altro; poi tocca **QR per la cassa**. Su A, con un ordine cominciato, apri **Ordini**, tocca **Scansiona QR** e inquadralo | «Scorte aggiornate» con i due prodotti. In **Vendita** le disponibilità sono cambiate e l'ordine cominciato è ancora lì | |
| 48 | Rileggi lo stesso QR, poi su A inquadra un QR d'ordine mostrato da un altro dispositivo o fotografato | «Niente di nuovo», poi «Questo QR è per l'operatore» | |
| 49 | Togli la modalità aereo prima ad A, poi a B | La coda si svuota su entrambi, i 20 pezzi contano una volta sola e l'annullamento compare una volta sola | |
| 50 | Ripeti la 47 e la 49 collegando prima B, poi A | Come sopra | |

## 4. Chiudere

1. Ferma `cloudflared` con `Ctrl+C`: l'indirizzo smette di funzionare.
2. Ripristina la configurazione, dalla cartella principale del progetto:

   ```sh
   mv backend/.env.backup backend/.env
   cd backend && php artisan config:clear
   ```

3. Elimina l'app dall'iPhone: è legata a quell'indirizzo. A ogni nuovo tunnel va reinstallata. Qui non ci sono ordini da perdere: sui dispositivi in uso, invece, l'app non va mai eliminata.

## Se qualcosa non va

- **«Da questo indirizzo non si può accedere»**: controlla `SANCTUM_STATEFUL_DOMAINS` e ripeti `php artisan config:clear`.
- **Pagina di errore di Herd**: verifica che `https://comanda.test` si apra sul Mac e che il comando contenga `--http-host-header`.
- **Offline non si apre**: riapri l'app con la rete, aspetta qualche secondo e riprova. Controlla anche di averla aperta dall'icona e non da Safari.
