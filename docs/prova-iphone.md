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

Se `backend/.env.backup` esiste già, `-n` non lo sovrascrive: una prova precedente non è stata chiusa. Esegui prima il ripristino del passo 5.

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

## 3. Installare l'app

1. Apri l'indirizzo in **Safari** su iPhone. Deve comparire la guida all'installazione.
2. Segui la guida: **Condividi**, poi **Aggiungi alla schermata Home**.
3. Apri **Comanda** dalla nuova icona e accedi **da lì**: l'app installata non vede l'accesso fatto in Safari.
4. Resta con la rete attiva per una decina di secondi, così l'app si salva sul dispositivo.

## 4. Provare

| Prova | Risultato atteso |
| --- | --- |
| Chiudi l'app dal selettore, attiva la modalità aereo (Wi-Fi spento) e riaprila | Si apre subito nell'area dell'utente, senza login |
| Tocca «Esci» in modalità aereo | Un messaggio dice che il server non risponde; l'utente resta dentro |
| Togli la modalità aereo, cambia un testo, esegui `npm run build`, poi metti l'app in secondo piano e riaprila | Compare «È disponibile una nuova versione»; nulla cambia finché non tocchi «Aggiorna ora» |
| Prima di toccare «Aggiorna ora», chiudi l'app dal selettore e riaprila | Si apre la versione vecchia e la proposta ricompare |
| Ruota l'iPhone in orizzontale | Notch e barra in basso non coprono testi o pulsanti |

La versione non cambia mai da sola, neanche se chiudi del tutto l'app e la riapri: resta quella vecchia e la proposta ricompare, se c'è rete. Per aggiornare serve la connessione. Se manca, un messaggio lo dice e la versione vecchia continua a funzionare.

iOS può ignorare l'orientamento orizzontale del manifest: in quel caso si gira il dispositivo a mano.

## 5. Chiudere

1. Ferma `cloudflared` con `Ctrl+C`: l'indirizzo smette di funzionare.
2. Ripristina la configurazione, dalla cartella principale del progetto:

   ```sh
   mv backend/.env.backup backend/.env
   cd backend && php artisan config:clear
   ```

3. Elimina l'app dall'iPhone: è legata a quell'indirizzo. A ogni nuovo tunnel va reinstallata.

## Se qualcosa non va

- **«Da questo indirizzo non si può accedere»**: controlla `SANCTUM_STATEFUL_DOMAINS` e ripeti `php artisan config:clear`.
- **Pagina di errore di Herd**: verifica che `https://comanda.test` si apra sul Mac e che il comando contenga `--http-host-header`.
- **Offline non si apre**: riapri l'app con la rete, aspetta qualche secondo e riprova. Controlla anche di averla aperta dall'icona e non da Safari.
