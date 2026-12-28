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
npm install && npx playwright install chromium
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

## Architettura

- `backend/`: Laravel 13 con Sanctum in modalità SPA (cookie di sessione). Le route di ogni ruolo stanno nel suo gruppo in `routes/api.php`, protetto dal middleware `role`.
- `frontend/`: Vue 3, TypeScript strict, Vite, Tailwind CSS v4. La build finisce in `backend/public`, quindi frontend e API hanno sempre la stessa origine: non c'è un dev server Vite separato.
- `backend/routes/web.php` manda alla SPA ogni path tranne `api`, `sanctum` e `assets`, che rispondono 404.
- `frontend/src/session.ts` contiene utente, login e logout; `router.ts` porta ogni ruolo alla propria area; `api.ts` è l'unico punto che parla con il server e recupera da solo un token CSRF scaduto.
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
- Dopo ogni `add`, adegua il sorgente in `components/ui/` e non i singoli usi: tocco di almeno 48×48 px, testi grandi, focus ben visibile. Non sovrascrivere i componenti già adattati. Se il componente usa animazioni (`animate-in`…), serve anche `tw-animate-css`.
- Solo tema chiaro. Nessun font o risorsa da CDN.
- Niente Livewire, Inertia, rendering lato server o WebSocket.

## Agent skills

### Issue tracker

Issues and specs live in GitHub Issues on `Toms15/comanda`; the main spec is issue #1, its tickets are sub-issues. See `docs/agents/issue-tracker.md`.

### Triage labels

The five default labels: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.
