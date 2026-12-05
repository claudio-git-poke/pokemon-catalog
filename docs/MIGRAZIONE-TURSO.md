# Migrazione gratuita a Turso

La prima fase crea e verifica una copia di tutte le 31 tabelle pubbliche del catalogo. La copia conserva ogni campo, chiave, JSON, URL, decisione manuale e riga di cronologia. Nessuna tabella viene cancellata da Supabase e il sito continua a usare la fonte attuale fino al passaggio successivo.

## Connessione

I segreti GitHub richiesti sono `TURSO_DATABASE_URL` e `TURSO_AUTH_TOKEN`, oltre ai già presenti `SUPABASE_URL` e `SUPABASE_SERVICE_ROLE_KEY`. I token restano nei segreti e non vengono inclusi nei rapporti. Il workflow **Connessione gratuita Turso** esegue soltanto una SELECT e verifica il supporto JSON.

## Copia verificata

Il workflow **Copia verificata catalogo su Turso**:

1. Controlla la destinazione, poi sospende i 13 workflow che scrivono in Supabase e annulla le loro esecuzioni pendenti. CI e workflow Turso restano attivi. Il rapporto `turso-paused-workflows.json` registra lo stato precedente per il ripristino.
2. Legge Supabase esclusivamente con GET e HEAD. Le tabelle vengono paginate mediante la chiave primaria, anche composta; non si usano offset crescenti.
3. Memorizza le righe originali come JSON nelle tabelle `_copy_<nome>`. Le credenziali del database non vengono copiate.
4. Salva il cursore soltanto nella transazione che completa la pagina. Una pagina interrotta si può ripetere senza duplicazioni.
5. Rilegge la copia e verifica chiavi, posizioni, conteggi, contenuti SHA-256 e una catena separata dei campi protetti da `manual_overrides`. Valori nulli e liste vuote restano distinti.
6. Pubblica `turso-snapshot-report.json` come artifact GitHub, con conteggi e hash ma senza contenuti delle carte o token. Una copia parziale riprende al prossimo avvio.

La prima esecuzione include anche il registro tecnico storico. I nuovi log dell'operazione restano in GitHub Actions e non aumentano il database Supabase. Il processo non abilita funzionalità a pagamento.

I lotti vengono inviati con un solo INSERT parametrizzato attraverso `json_each`, limitando dimensione e numero di righe. Non si rilegge uno stato che la stessa transazione ha appena confermato. Un'esecuzione più recente può sostituire quella in corso: le transazioni completate e i punti di verifica restano salvati e la pagina interrotta viene ripetuta.

## Passaggio del sito

Una copia verificata non equivale ancora al passaggio delle API. Il rapporto riporta esplicitamente `cutover: false`. Prima di cambiare il sito occorrono il livello di compatibilità per le richieste di ricercaDB, la protezione delle scritture manuali e l'adattamento degli importatori. La copia originale Supabase va conservata finché questi controlli non sono completati.

Il piano gratuito Turso ha limiti di spazio e operazioni. I successivi aggiornamenti devono modificare soltanto righe effettivamente cambiate e conservare un registro tecnico limitato, evitando di riscrivere continuamente l'intero catalogo.

## Letture e protezioni dopo la copia

Il workflow **Prepara indici e protezioni Turso** attende che la copia sia interamente verificata. Prepara gli indici di ricerca, le viste con i nomi originali e i gruppi di simboli con gli stessi identificativi PostgreSQL. La lettura pubblica ammette soltanto tabelle e campi del contratto originale; la cronologia privata resta esclusa.

Le modifiche SQL sulle viste del catalogo vengono acquisite come manuali. I worker impostano invece `mode='automatic'` nella propria transazione e lo ripristinano prima del commit. I trigger conservano le protezioni precedenti, anche per valori nulli, array vuoti e JSON vuoti. Le correzioni delle varianti prevalgono su quelle generali della carta; una scelta manuale aggiorna anche la ricerca e viene aggiunta alla cronologia append-only. Una modifica non valida annulla l'intera transazione.

Gli hash `_hash` certificano la copia iniziale. Una modifica successiva viene marcata `pending` finché il writer non aggiorna il digest: quel marcatore non viene presentato come un hash verificato del contenuto corrente. I campi interni non fanno parte dell'API pubblica.

La preparazione degli indici non effettua il cambio del sito e non riattiva gli importatori Supabase.

## API del sito e di ricercaDB

Il percorso `/api/catalog-db/rest/v1/<tabella>` conserva il protocollo di lettura usato dal client Supabase: filtri, campi JSON, relazioni, conteggio, paginazione e risposte singole. Le funzioni di identificazione, copertura, simboli e feed Bindex passano dallo stesso adattatore. Non è un'implementazione completa di PostgREST: operatori e funzioni non supportati restituiscono un errore esplicito. Tabelle private e RPC degli importatori non sono esposte.

La scelta del backend è esplicita e resta disattivata per impostazione predefinita. In Vercel servono `TURSO_DATABASE_URL` e `TURSO_AUTH_TOKEN` come segreti del server. `CATALOG_TURSO_PREVIEW=1` abilita soltanto le letture del nuovo endpoint, utili al confronto prima del passaggio. Per il passaggio effettivo occorrono entrambi `CATALOG_DATABASE=turso` e `NEXT_PUBLIC_CATALOG_DATABASE=turso`, con un nuovo build. Le credenziali Turso non devono mai avere il prefisso `NEXT_PUBLIC_`.

Il client del sito mantiene le sue richieste attuali e usa la nuova base REST. Le route server usano lo stesso adattatore direttamente, senza richieste HTTP del server a se stesso. Gli aggiornamenti della pagina leggono il piccolo contatore di revisione, senza aprire websocket Supabase quando il backend è Turso.

Il salvataggio di una carta legge e aggiorna il documento nella stessa transazione. Le protezioni inviate da un modulo vecchio non sovrascrivono quelle aggiunte nel frattempo. La conferma dei campi esistenti controlla i valori attesi e rifiuta una schermata non aggiornata. L'intestazione pubblica `x-catalog-write-mode` non può autorizzare una modifica automatica: soltanto le route server scelgono quella modalità.

Ogni modifica manuale aggiunge una versione alla coda privata `_catalog_manual_outbox`; gli aggiornamenti automatici non la svuotano. Il worker di pubblicazione dovrà rielaborare queste versioni e confermarle soltanto se non sono cambiate durante il lavoro. La presenza della coda non indica che il worker sia già stato adattato.

Prima dell'attivazione: completare la copia e gli indici, verificare il nuovo endpoint con le richieste reali, configurare i segreti in Vercel e adattare gli importatori. I workflow Supabase restano sospesi. La modifica della base URL di ricercaDB va fatta dopo questo confronto, conservando colonne, tag e chiavi esistenti.

## Preparazione degli importatori

`data/turso-worker-pg-schema.json` contiene soltanto il codice e la struttura del database originale: 31 tabelle, 4 viste, 71 funzioni, 82 trigger, 141 vincoli e relativi permessi. Non contiene righe, token o credenziali. Le impostazioni delle sequenze a 64 bit sono stringhe, per conservarle esattamente.

Un worker temporaneo può ricreare questo schema in PostgreSQL e caricare i dati di Turso, mantenendo le regole di importazione esistenti. La disattivazione dei trigger riguarda soltanto il caricamento nel database temporaneo e viene ripristinata prima del lavoro. I vecchi eventi tecnici restano su Turso; nel worker basta riservare identificativi superiori a quelli esistenti. La cronologia manuale viene invece caricata integralmente.

I trigger privati del worker registrano la prima versione letta e l'ultima scritta di ciascuna chiave. La funzione di confronto applica soltanto campi cambiati dal worker e ancora uguali al valore iniziale: modifiche umane intervenute nel frattempo, valori vuoti protetti e righe cancellate prevalgono. Collisioni fra nuove identità diverse sono errori espliciti.

Gli archivi delle differenze sono compressi e cifrati con AES-256-GCM, con autenticazione e limiti di dimensione. Prima di pubblicare una differenza occorrerà salvarne l'archivio cifrato e la chiave esclusivamente nel registro privato della destinazione, quindi poter riprendere una pubblicazione interrotta. Nessun archivio con dati in chiaro deve essere allegato a un workflow pubblico.

Questi moduli preparano il motore del worker e sono verificati con PostgreSQL reale via PGlite. Non avviano ancora importazioni né pubblicazioni di dati: mancano l'esecutore temporaneo, il ripristino degli archivi pendenti e il publisher transazionale. La pianificazione resta sospesa fino al completamento di questi componenti.

## Pubblicazione ripetibile

`scripts/turso-worker-publish.mjs` prepara un archivio privato cifrato nella destinazione prima di modificare il catalogo. I blocchi incompleti hanno stato `staging` e non possono pubblicare righe. Dopo l'autenticazione dell'archivio, ogni lotto salva dati e cursore nella stessa transazione; un nuovo avvio riprende dalla prima differenza non confermata.

I genitori vengono inseriti prima dei figli e le cancellazioni seguono l'ordine inverso. Nuove stampe tengono conto anche delle correzioni del genitore arrivate dopo l'avvio del worker; ricerca e indici riflettono il valore effettivo. Le modifiche sono raggruppate per tabella e dimensione del messaggio, evitando una richiesta di rete per ogni riga.

Le date dei feed vengono assegnate al momento della pubblicazione. La coda manuale viene confermata soltanto alla fine e soltanto per la versione effettivamente elaborata: una correzione successiva rimane in attesa. La chiave e i blocchi cifrati vengono eliminati dopo la pubblicazione completa; restano il digest e i metadati dell'esecuzione. Un'identità nuova già occupata sospende il lotto conservando l'archivio.

Il registro è privato e non richiede artifact pubblici con dati del catalogo. Restano da collegare questi moduli all'esecutore temporaneo e alla ripartenza dei worker; questo codice da solo non riattiva nessun importatore.

## Limiti gratuiti e freno dei consumi (17 novembre 2026)

La prima copia ha esaurito la quota gratuita mensile di 10 milioni di righe scritte e Turso ha bloccato l'account fino al rinnovo. Turso conta anche ogni voce di indice e ogni riga toccata dai trigger. Le cause:

- il registro tecnico `catalog_sync_events` (1.130.600 righe, più di metà della copia), con circa tre scritture per riga;
- la preparazione degli indici, della ricerca a testo e della tabella dei tag sulle 349.530 stampe.

I workflow **Copia verificata catalogo su Turso** e **Prepara indici e protezioni Turso** sono disattivati. Supabase ha superato il limite gratuito di 500 MB: il catalogo resta fermo fino al passaggio a Turso.

Correzioni:

- Il registro v4 scrive gli eventi solo nell'output del processo (log di GitHub Actions). Nel database resta il riepilogo dell'esecuzione, aggiornato al massimo ogni 30 secondi. La pagina `/automazione` rimanda ai log di GitHub Actions invece di interrogare il database ogni secondo. Le differenze dei worker non includono più `catalog_sync_events`.
- `scripts/turso-budget.mjs` legge i consumi ufficiali dalla Platform API di Turso e divide la quota residua fino all'80% del limite sui giorni e sulle esecuzioni rimanenti. Senza credenziali o con una risposta non valida il freno blocca le scritture.
- `publishWorkerDelta` accetta `writeBudget`: stima il costo di ogni lotto prima di eseguirlo e si ferma conservando il cursore, per riprendere all'esecuzione successiva.

Costi misurati sullo schema reale (`tests/helpers/turso-fixture.mjs`):

| Tabella | Righe modificate per riga pubblicata | Stima in scritture Turso, con margine |
|---|---|---|
| Stampa (`catalog_search_entries`) | circa 27 | 35 |
| Carta (`cards`) | circa 5 | 20 |
| Altre tabelle | — | 8 |

Stime ricalibrate il 18 novembre 2026 sul contatore ufficiale (vedi sotto).

Un aggiornamento di massa delle 349.530 stampe costerebbe quindi più del doppio dell'intera quota mensile gratuita. I recuperi retroattivi devono procedere a rate, entro il budget di ogni esecuzione.

Segreti necessari per il freno:

- `TURSO_API_TOKEN`: token della Platform API, creato dalla dashboard Turso o con `turso auth api-tokens mint`;
- `TURSO_ORGANIZATION`: slug dell'organizzazione o dell'account;
- facoltativo `TURSO_RESET_DAY`: giorno di rinnovo della quota, predefinito 1.

## Migrazione tramite file (account del collaboratore)

La nuova migrazione non scrive righe su Turso con istruzioni SQL. Il workflow **Migrazione Turso tramite file** (solo avvio manuale) procede così:

1. Legge Supabase solo con GET e HEAD.
2. Costruisce in locale, su GitHub Actions, un file SQLite completo: copia verificata con le catene SHA-256, indici, ricerca a testo, tag, gruppi di simboli e protezioni manuali. Il codice di copia e preparazione è lo stesso già verificato, eseguito su `scripts/sqlite-file-client.mjs`.
3. Esegue un controllo di integrità del file e ne unisce il WAL.
4. Con `upload=true` crea un NUOVO database tramite la Platform API (seed `database_upload`) e carica il file. Se il database esiste già, il workflow si ferma.
5. Verifica il database caricato leggendo solo gli stati della copia e `max(_position)` di ogni tabella, cioè poche centinaia di righe.

Il registro tecnico è vuoto all'origine e resta vuoto. Il file temporaneo viene cancellato a fine esecuzione e non viene pubblicato come artifact.

Prova del 18 novembre 2026 (`Prova caricamento file su Turso`): un file di 50.000 righe è stato caricato e letto correttamente. Il contatore ufficiale dei consumi non si era ancora aggiornato dopo sei minuti; il workflow orario **Consumi Turso** stabilisce se il caricamento conta tra le righe scritte. Il catalogo si carica solo dopo questa conferma.

## Worker su Turso

Il workflow **Worker catalogo su Turso** sostituisce i 13 workflow Supabase. Ogni esecuzione segue questi passi:

1. **Budget.** Legge i consumi ufficiali e calcola il budget dell'esecuzione (`check-turso-budget.mjs`). Senza budget non fa nulla.
2. **Pubblicazioni sospese.** Se una pubblicazione precedente è rimasta a metà, riprende solo quella (`resume`).
3. **Ripristino.** Altrimenti ripristina il catalogo da Turso in un PostgreSQL 17 temporaneo, il servizio del job, con lo schema originale. Questo legge circa una riga Turso per riga del catalogo. Poi installa i trigger che registrano le differenze.
4. **Importatori.** Avvia PostgREST in locale con un segreto JWT casuale; il proxy `rest-prefix-proxy.mjs` espone `/rest/v1`. Gli importatori girano senza modifiche, convinti di parlare con Supabase.
   - Gruppo A: importazione principale, fonti aggiuntive, fonti promo, uscite speciali, confezioni.
   - Gruppo B: recuperi retroattivi, inventario, confronti, copertura.
5. **Raccolta.** Raccoglie le righe modificate, escluse le tabelle mai pubblicate (registro tecnico, contatore realtime, cronologia manuale).
6. **Pubblicazione.** Le divide in pacchetti cifrati ordinati (al massimo 10.000 differenze ciascuno) e le pubblica entro il budget. Quello che non entra resta in coda: l'esecuzione successiva lo pubblica prima di fare nuovo lavoro.

Le correzioni manuali fatte su Turso durante l'esecuzione prevalgono campo per campo (`mergeWorkerChange`). La coda `_catalog_manual_outbox` non viene confermata dal worker.

Con `publish=false` il workflow esegue tutto tranne la scrittura su Turso e riporta le differenze con la stima delle scritture.

Prove del 18 novembre 2026:

- **Prova senza scritture (gruppo A, 8 minuti).** Ripristino in 6 minuti; PostgREST e importatori invariati funzionanti; 15.888 differenze raccolte.
- **Prima pubblicazione vera.** 15.969 differenze in 2 pacchetti; 6.592 pubblicate entro il budget, il resto in coda. Il contatore ufficiale ha registrato 115.390 righe scritte, contro una stima di 304.905: il 38%. I fattori di `turso-budget.mjs` sono stati ricalibrati sul costo misurato più un margine del 30%.
- **Letture.** Circa 1 milione per ripristino e circa 1,7 milioni per pubblicare 6.592 differenze, perché i controlli delle protezioni rileggono le righe. Con due esecuzioni al giorno restano sotto un terzo del limite mensile di 500 milioni.

Pianificazione: alle 03:41 UTC gira il gruppo A con 30 minuti di importazione principale, alle 15:41 UTC il gruppo B. Un'esecuzione che trova pacchetti in coda li pubblica senza avviare nuovo lavoro.

## Ricerche di ricercaDB su Turso

Il workflow **Controllo ricerche su Turso** esegue le ricerche tipiche di ricercaDB sul database vero. Usa un token di sola lettura e lo stesso adattatore del sito, e riporta per ogni ricerca le righe lette (dichiarate dal server), il tempo e il piano di esecuzione.

Primo controllo (18 novembre 2026):

| Ricerca | Righe lette | Tempo | Esito |
|---|---|---|---|
| Per nome, anche con lingua o timbro | 2.000–23.000 | 0,2–6,7 s | indice di ricerca a testo |
| Per espansione, anche con numero | 2.700–5.700 | 0,1–0,3 s | indice |
| Per solo numero o solo totale | circa 361.000 | 18–27 s | scansione completa |
| Lingua più finitura | 177.000 | 3 s | lettura dei tag di ogni stampa |

Correzioni:

- Nuovi indici su `collector_number` e `denominator` delle stampe. Su un database già caricato si creano una volta con l'opzione `indexes` del workflow, che richiede almeno un milione di scritture di margine; le costruzioni future li includono già.
- I filtri `cs` e `ov` sui tag delle stampe usano la tabella indicizzata `_catalog_entry_tags` invece di aprire l'elenco dei tag di ogni riga.

Feed incrementali per Bindex (`/api/bindex/changes`, `/api/bindex/printings`): ogni pagina ordinava l'intera tabella per data di modifica, e `printings` superava i 100 secondi sulle 152.000 righe dell'inventario. Correzioni:

- indici su data di modifica più chiave per `set_carte`, `set_espansioni`, `set_carte_immagini` e `catalog_printing_inventory`, creati con lo stesso workflow `indexes`;
- paginazione con confronto per tuple `(tempo, chiave) > (?, ?)`;
- query dirette sulle tabelle `_copy_`, perché SQLite non riconosce un indice di espressione attraverso una vista.

Pagina `/carte` (18 novembre 2026): i conteggi "con foto" e "senza foto" superavano i 30 secondi di Vercel. La prima pagina ordinava tutte le 195.247 carte, e ogni apertura leggeva circa un milione di righe. Correzioni:

- indice `_catalog_idx_cards_catalog_order` (sigla, numero, id) per l'ordine della pagina;
- indice `_catalog_idx_cards_photo` (stato, foto), con cui entrambi i conteggi si risolvono dentro l'indice;
- conteggi esatti memorizzati in `_catalog_count_cache`, condivisa fra le istanze del server, oltre che in memoria. Valgono finché non cambia la revisione del catalogo, che le protezioni incrementano a ogni scrittura, e comunque al massimo 6 ore. Riguarda solo le tabelle protette; senza la tabella di memoria il conteggio viene calcolato.

## Scritture più leggere (protezioni versione 3, 18 novembre 2026)

Le protezioni delle correzioni manuali eseguivano scritture che non cambiavano nulla. Con la versione 3:

- una scrittura automatica senza correzioni manuali, né prima né dopo, non riscrive la riga una seconda volta;
- il worker incrementa la revisione del catalogo una sola volta per lotto, mentre le modifiche manuali dal sito la incrementano a ogni riga come prima;
- per le stampe aggiornate, ricerca a testo e tag si riscrivono solo se cambiano;
- il pubblicatore riscrive l'hash solo delle righe modificate dalle protezioni.

Righe modificate per riga pubblicata, misurate in `tests/turso-write-cost.test.mjs` (gli indici vanno aggiunti a parte):

| Caso | Prima | Dopo |
|---|---|---|
| Stampa aggiornata con tag invariati | 26,6 | 3,3 |
| Stampa aggiornata con tag cambiati | 27,6 | 20,3 |
| Stampa nuova | 16,5 | 13,5 |
| Carta aggiornata o nuova | 6,3 | 3,3 |

Il workflow **Controllo ricerche su Turso** installa la nuova versione con l'opzione `guards`. Usa lo stesso gruppo di concorrenza del worker e segna l'API come non pronta durante la sostituzione dei trigger.

Soglia di arresto: 90% fino al rinnovo del 1° dicembre 2026 (`TURSO_STOP_RATIO`, `TURSO_STOP_RATIO_UNTIL`), poi di nuovo 80%. Il valore massimo ammesso è 90%.

Misura sul contatore ufficiale con le protezioni v3: un'esecuzione del gruppo A (30 minuti) ha raccolto 46.121 differenze, divise in 5 pacchetti. Le prime 14.300, tutte carte, sono costate 145.124 righe scritte contro 286.000 stimate, circa 10,1 per carta. I fattori diventano: carta 13, stampa 30 (riduzione misurata nei test, da ricalibrare sul contatore), inventario 10, altre 8.

Spesa anticipata di novembre 2026: la quota gratuita si azzera il 1° del mese, quindi spenderla prima non toglie nulla.

- Fino al 1° dicembre il freno distribuisce il residuo, fino al 90%, sui giorni che mancano al 25 novembre invece che a fine mese (`TURSO_SPEND_BY`).
- Il tetto per esecuzione sale a 900.000 scritture stimate (`TURSO_MAX_RUN_WRITES`).
- Dopo il 25 resta disponibile solo il residuo; dal 1° dicembre (`TURSO_FRONT_LOAD_UNTIL`) tornano la distribuzione su tutto il mese, il tetto di 400.000 e la soglia dell'80%.

Pianificazione robusta (18 novembre 2026): lo scheduler di GitHub ha ritardato o saltato molti avvii. Quel giorno il turno delle 15:41 UTC non è partito e il controllo orario dei consumi è partito una volta sola.

- Il worker si avvia otto volte al giorno: gruppo A alle 00:41, 06:41, 12:41 e 18:41 UTC; gruppo B alle 03:41, 09:41, 15:41 e 21:41 UTC.
- Il budget di scrittura di ogni esecuzione è proporzionale al tempo trascorso dall'avvio dell'ultima esecuzione riuscita, letto dall'API di GitHub (`actions: read`). Il calcolo è la quota residua moltiplicata per il tempo trascorso dall'esecuzione precedente, diviso il tempo tra quell'esecuzione e la scadenza (il 25 novembre durante la spesa anticipata, altrimenti il rinnovo).
- Un turno saltato rende più grande il successivo, quindi il ritmo complessivo non dipende da quanti avvii partono davvero. Senza il dato sull'esecuzione precedente la quota viene divisa per otto esecuzioni al giorno.

Misura delle stampe con le protezioni v3: la pubblicazione della coda delle 15:48 UTC (31.821 differenze: 10.435 carte, 9.310 stampe, 12.076 righe di code e riepiloghi), insieme a una piccola esecuzione successiva, è costata 333.781 righe scritte contro 528.495 stimate. Al netto delle carte, ogni stampa costa circa 17–20 righe scritte: il fattore passa da 30 a 25.

Copertura su Turso: il ricalcolo del 18 novembre alle 16:57 UTC conta 199.674 carte importate. I riepiloghi di copertura e qualità vengono pubblicati prima delle altre differenze.

Chiusura di novembre 2026: la scadenza della spesa anticipata è anticipata al 23 novembre. Dal 23 al 30 la soglia sale al 95% (`TURSO_ENDGAME_RATIO`, `TURSO_ENDGAME_FROM`) con turni di al massimo 300.000 scritture stimate (`TURSO_ENDGAME_MAX_RUN_WRITES`): anche con il contatore in ritardo di un turno, l'account resta sotto il limite. Il valore massimo ammesso è 95%; dal 1° dicembre tornano 80% e il tetto di 400.000.

Pianificatore a catena (18 novembre 2026): lo scheduler di GitHub non ha avviato il worker nemmeno una volta, e il controllo orario dei consumi è partito due volte in un giorno. Il workflow **Pianificatore worker Turso** aspetta il prossimo turno (ogni 3 ore alle :41 UTC), avvia il worker se non ce n'è già uno in corso e poi riavvia se stesso. Gli avvii manuali funzionano sempre. Un cron ogni 6 ore lo riattiva se la catena si interrompe, e gli orari del worker restano come riserva.

Correzione delle stime (19 novembre 2026): fra le 02:49 e le 18:41 UTC il contatore reale è salito di 708.560 righe scritte, contro 0,96–1,1 milioni stimate (rapporto 0,64–0,74). Con `TURSO_ESTIMATE_RATIO=0.7` il freno divide la quota reale spettante a ogni esecuzione per questo rapporto: ogni turno spende la sua parte effettiva invece di circa il 70%. La soglia resta verificata sul contatore ufficiale prima di ogni esecuzione.

Popolamento rapido (19 novembre 2026, sera): ogni turno pubblica il massimo consentito (900.000 scritture stimate) finché il contatore non raggiunge il 90%. Raggiunto il 90% (`TURSO_ENDGAME_AT`), il margine fino al 95% si distribuisce in proporzione al tempo fino al rinnovo del 1° dicembre, con turni di al massimo 300.000.

Turni ogni 30 minuti (19 novembre 2026, sera): il pianificatore avvia il worker a :11 e :41 di ogni ora.

- Ogni turno pubblica la sua parte della coda, al massimo 250.000 scritture stimate fino al 90% e 100.000 dopo. Turni piccoli e frequenti tengono un ritardo di un'ora del contatore ufficiale lontano dal limite.
- Un nuovo ripristino con giro di lavoro parte solo a coda vuota e almeno 150 minuti dopo il precedente (`WORK_INTERVAL_MINUTES`, tabella `_catalog_worker_state`), per non spendere un milione di letture a ogni turno.
- Il gruppo dei turni di lavoro si alterna ogni 3 ore.

Correzione del 20 novembre 2026: sui pacchetti di tag e metadati le scritture reali sono state circa 1,3 volte la stima (non 0,7), quindi `TURSO_ESTIMATE_RATIO` torna a 1. L'intervallo minimo fra due giri di lavoro scende a 60 minuti: con la coda vuota il worker restava fermo più di un'ora. Le letture restano ampiamente nel limite (circa 10 letture per scrittura).

Alternanza dei gruppi (20 novembre 2026): il gruppo di un giro di lavoro non dipende più dall'orario ma si alterna A, B, A… (colonna `last_group` di `_catalog_worker_state`). Prima un turno di riserva in ritardo poteva scegliere B più volte di fila: dal 18 al 20 novembre l'importazione del catalogo (A) non era mai ripartita.

## Copia locale (dal 20 novembre 2026)

Per non spendere le scritture di Turso, il lavoro continua su una copia del catalogo conservata nella cache di GitHub Actions.

- **Workflow "Catalogo locale"** (`catalog-local.yml`). Ogni giro ripristina nel PostgreSQL temporaneo la copia salvata dal giro precedente (`pg_dump`, chiave `catalog-local-copy-<run>`). Esegue un gruppo di lavoro, alternando A e B (`state.json` nella copia), salva di nuovo la copia e avvia subito il giro successivo. Solo il primo giro, senza copia salvata, ripristina da Turso. Turso non viene né letto né scritto. Per fermare la catena basta disattivare il workflow.
- **Workflow "Carica la copia locale su Turso"** (`catalog-local-upload.yml`). Costruisce il file del catalogo dalla copia locale, attraverso il PostgREST locale come nella migrazione da Supabase, e con `upload=true` lo carica in un database NUOVO (predefinito `pokemon-catalog-2`). Il sito passa al nuovo database cambiando l'indirizzo su Vercel. Il caricamento di un file è stato misurato a zero righe scritte.
- **Arresto automatico.** A fine giro `local-copy-stats.mjs` conta carte e foto della copia. Quando due giri A di fila aggiungono ciascuno meno di 10 carte e meno di 10 foto, la catena si ferma e avvia la costruzione del file (senza caricamento).
- **File da scaricare.** Con `artifact=true` il file SQLite costruito viene allegato al giro ("pokemon-catalog-sqlite", 90 giorni), senza la cronologia delle modifiche manuali, perché il repository è pubblico. Il database caricato su Turso invece la conserva.
- **Dopo il caricamento** si torna al worker Turso con controllo periodico, puntato sul nuovo database.
- **Errori.** Un giro fallito non salva niente, nemmeno i conteggi, e la catena riprova fino a 3 volte di fila. Il download di PostgREST viene ritentato. Gli input `group` e `reset_quiet` permettono di forzare il gruppo e azzerare il conteggio dei giri A senza novità.
- **Giri A più lunghi (21 novembre 2026).** L'importazione principale dei giri locali ora ha 90 minuti invece di 30 (`CATALOG_RUN_MINUTES`). Il giro A aggiungeva circa 650 carte per volta, e fra ripristino, salvataggio e passi fissi circa 15 minuti per ciclo non lavorano sulle fonti. La copia viene salvata solo a fine giro: se un giro fallisce si perde al massimo quel giro.
- **Giri A da 3 ore (21 novembre 2026, sera).** L'importazione principale passa a 180 minuti (timeout del passo 215, del job 345 minuti: il massimo di GitHub per un job è 360). Un giro che fallisce o va in timeout non salva niente e perde fino a tre ore di lavoro; la catena riprova da sola fino a 3 volte.
- **Giri A di nuovo da 30 minuti (21 novembre 2026, notte).** Il giro da 180 minuti ha aggiunto 614 carte, come quelli da 30 (circa 630–650): il numero di carte nuove per giro non dipende dal tempo, ma da altro nelle fonti. Giri più corti fanno più giri al giorno.
- **Dove nascono le carte nuove (21 novembre 2026, notte).** L'importazione principale non inserisce più niente (il catalogo base è completo): nel giro da 3 ore ha fatto 1.530 cicli con 0 carte. Le carte nuove vengono dal passo "Fonti aggiuntive EN TH ID", cioè dai cataloghi ufficiali thailandese e indonesiano, una scheda al secondo, con un budget di 8 minuti per giro: circa 600 carte. Nei giri locali l'importazione principale passa a 8 minuti e il passo delle fonti aggiuntive a 120 (`SUPPLEMENTAL_MINUTES`; il worker Turso resta a 8). Ogni pagina viene salvata solo dopo tutte le sue schede e la sessione si ferma da sola 30 secondi prima del limite.
- **Passate ripetute (21 novembre 2026, notte).** Una sessione delle fonti aggiuntive tratta al massimo 20 pagine per lingua: con i 120 minuti il passo finiva dopo 18 minuti con circa 1.150 carte. Ora `run-supplemental-sources.mjs` ripete le passate fino alla fine del tempo o finché non c'è più nessuna pagina da fare.
- **Fonti promo a passate ripetute (22 novembre 2026).** I cataloghi thailandese e indonesiano sono stati letti per intero (il passo ora termina in un secondo). Le carte nuove vengono ora da "Fonti promo e varianti" (Pokumon, Bulbapedia, Limitless), che si fermava dopo 8 minuti con circa 350 carte. Nei giri locali `run-research-sources.mjs` ripete le passate fino a 120 minuti (`RESEARCH_MINUTES`) o finché non c'è più lavoro; il worker Turso resta a 8.

## Passaggio al database `pokemon-catalog-2` (26 novembre)

Il catalogo riempito sulla copia locale è stato caricato come file in un nuovo database Turso, `pokemon-catalog-2`. Il caricamento è costato 19 righe scritte. Vercel legge ora `TURSO_DATABASE_URL` e `TURSO_AUTH_TOKEN` del nuovo database. Il database vecchio `pokemon-catalog` è stato cancellato dopo aver verificato che non mancava nessuna modifica manuale (l'ultima era del 16 novembre).

**Doppioni tra fonti.** Prima del caricamento `db/catalog-merge-duplicates.sql` (workflow **Unisci i doppioni nella copia locale**, prova a vuoto per impostazione predefinita) ha unito 34.425 carte documentate due volte da fonti diverse, con stesso set, lingua, numero e nome. Restano 310.661 carte. Sono state eliminate solo le copie delle fonti di supporto (Limitless, siti ufficiali asiatici, PkmnCards, Bulbapedia, Pokumon), con variante da identificare e senza modifiche manuali. La carta tenuta ha ricevuto righe di ricerca, inventario, collegamenti alle confezioni e la foto se non l'aveva (3.991 foto). I 481 gruppi in cui una stessa fonte compare due volte sono stati lasciati intatti. L'unione ha lasciato nella cronologia manuale 72.841 righe del 26 novembre, con ruolo `postgres`: sono la traccia dell'unione, non modifiche fatte a mano.

**Nessun nuovo doppione.** `persistEvidence` non ricrea una carta già unita, perché la riga di ricerca della fonte punta alla carta tenuta. Inoltre collega una nuova fonte alla carta esistente di un'altra fonte con stesso set, lingua, numero e nome, invece di crearne una seconda.

**Lavoro periodico.** Il worker Turso punta a `pokemon-catalog-2` e parte una volta al giorno (04:41 ora di Roma), alternando il gruppo A e il gruppo B. Il controllo delle ricerche usa lo stesso database. Il workflow **Confronta modifiche manuali tra i database Turso** riassume la cronologia manuale in sola lettura.

**Foto ufficiali delle promo giapponesi.** La fonte `research-pokemon-card-jp` (`scripts/pokemon-card-jp.mjs`) scorre la ricerca di www.pokemon-card.com e apre solo le schede delle promo, dove il numero è indicato come `007 / SM-P`. Aggiunge la foto ufficiale solo se nel catalogo esiste una sola carta con lo stesso set promo, numero e Pokémon. I nomi giapponesi sono tradotti con la tabella delle specie di PokeAPI (`data/species-names-ja.json`). La fonte non crea carte e non sostituisce foto esistenti; trainer ed energie senza nome di Pokémon restano escluse.

## Schede dei set (27 novembre)

`data/set-sheets.json` contiene una scheda per ogni codice di set del catalogo (la `sigla` delle carte, per esempio `SV08@INT`, `SV8A@JP`, `30C@EN`): nome, serie, data di uscita, carte ufficiali e totali, codice ufficiale, logo e fonte. È un file di dati statico, non una tabella: non costa scritture su Turso e non tocca `set_espansioni`, che resta la tabella esportata verso Bindex.

`scripts/build-set-sheets.mjs` lo genera da tre fonti:
- i dettagli dei set di TCGdex, in tutte le lingue del catalogo;
- l'archivio Card Atlas, per i set ufficiali giapponesi, coreani e taiwanesi (il nome è preso solo se le prime carte vengono dallo stesso prodotto);
- gli elenchi dei set di Limitless, in inglese e giapponese.

Una fonte meno preferita completa solo i campi vuoti, e solo se descrive lo stesso set (totali compatibili). `src/lib/set-sheet-lookup.mjs` trova la scheda di una sigla:
- prima per corrispondenza esatta;
- poi senza separatori (`SM-P` = `SMP`);
- poi tramite il codice ufficiale TCGdex (`AQ` = `ecard2`);
- infine dall'edizione originale con lo stesso codice (giapponese per le edizioni asiatiche, inglese per le altre), segnalata con `derived_from` o `filled_from`.

Il 27 novembre il 95% delle carte ha una scheda (prima il 38%). Restano senza scheda soprattutto le stampe speciali di Pokumon, i set solo thailandesi e indonesiani (MA, AC, AS) e le carte senza numero.

Il sito legge le schede da `/api/set-sheets`. Il catalogo mostra il nome del set sotto ogni carta e lo propone nel filtro Espansione; la scheda della carta ha un riquadro "Set". Il workflow **Schede dei set** rigenera il file ogni lunedì e lo salva su `main` solo se è cambiato e se le schede non calano di oltre il 5%, il che indicherebbe una fonte non raggiungibile.

## Dati dalle gemelle (27 novembre)

Circa 140.000 carte, aggiunte dalle fonti di supporto (Limitless, pkmncards, Pokumon, siti ufficiali asiatici), non avevano nessun tag: il recupero dei tag lavora solo sulle carte di TCGdex e Atlas. Molte sono però la stessa stampa di una carta già documentata in un'altra lingua.

Il passo **B · Dati dalle gemelle** (`scripts/run-twin-traits.mjs`, logica in `scripts/twin-traits.mjs`) funziona così:
- **Gemelle.** Cerca le carte con lo stesso set (riconosciuto tramite le schede dei set, anche con codici diversi come SSP e sv08) e lo stesso numero. Le edizioni occidentali e asiatiche restano separate, perché la numerazione è diversa.
- **Cosa copia.** Sulle carte senza nessun tag copia solo i dati che non cambiano con la lingua: rarità, tipo, PS, stadio, illustratore, regolamento, categoria e tipo di carta. Preferisce l'edizione inglese, e copia una famiglia di tag solo se le gemelle sono d'accordo.
- **Cosa non copia.** Finitura, timbri, formati e varianti.
- **Controllo del Pokémon.** Il Pokémon deve coincidere (`data/species-names.json`, nomi delle specie in giapponese, coreano, cinese, inglese, francese, tedesco, italiano e spagnolo da PokeAPI). Nei set promo il Pokémon deve essere riconosciuto da entrambe le parti.
- **Foto.** Copia la foto solo da una gemella della stessa lingua.

I dati finiscono in una riga di ricerca `twin:<id carta>` con verifica `catalog`, così non entrano nella coda verso Bindex né nell'inventario delle stampe. La riga viene tolta quando la carta ottiene tag propri.

La prova sul file del 26 novembre:
- 100.076 carte completate su 137.651 senza tag, più 1.079 foto;
- 6.887 gemelle scartate perché il Pokémon non coincideva.

Tra le scartate ci sono le promo `SM-P@JP` del catalogo originale. Sono senza fonte e numerate come l'elenco inglese (Tsareena al n. 7, dove la 007/SM-P ufficiale è Vikavolt): vanno ripulite a parte.

## Blocco delle letture del 27 novembre

**Cosa è successo.** Tra le 01:05 e le 03:05 UTC del 27 novembre una pubblicazione del worker (circa 19.000 righe) ha consumato 1,39 miliardi di letture. Le letture del mese sono così arrivate a 1,56 miliardi, oltre il limite gratuito di 500 milioni, e Turso ha bloccato l'account fino al rinnovo del 1° dicembre (sito in errore 503).

**La causa.** Il trigger delle protezioni manuali calcolava il numero della prossima voce di cronologia con `max(json_extract(_row,'$.id'))` sull'intera `_copy_catalog_manual_history`, senza indice, per ogni riga scritta, anche in modalità automatica. Con 146 voci il costo era trascurabile. L'unione dei doppioni del 26 novembre aveva portato la cronologia a 72.987 voci: circa 73.000 letture per riga pubblicata. Il consumo orario (workflow **Diagnosi letture Turso**) e una riproduzione locale (piano `SCAN _copy_catalog_manual_history`) lo confermano.

**Correzioni.**
- **Protezioni versione 4.** Indice `_catalog_history_id` sull'id della cronologia; i due massimi sono letti in sottoquery valutate solo per le scritture manuali, tramite indice. Un test fallisce se il piano torna a contenere una scansione della cronologia, e verifica la numerazione anche con posizioni e id fuori ordine.
- **Aggiornamento automatico.** Il worker installa la versione corrente delle protezioni come primo passo, prima di ripristinare o pubblicare; se l'aggiornamento non riesce, l'esecuzione si ferma.
- **Tetto di letture.** La pubblicazione conta le righe lette dalle risposte di Turso (`rows_read`). Si ferma al tetto di letture calcolato dal budget (`READ_BUDGET`, prima usato solo dal ripristino) e si interrompe con un errore se una riga pubblicata costa più di 500 letture (`MAX_READS_PER_ROW`).
- **Orari.** Due avvii al giorno (04:41 e 16:41 ora di Roma), con lavoro nuovo al massimo ogni 23 ore. L'avvio delle 04:41 del 27 novembre era stato saltato da GitHub.

## Foto ufficiali pokemon.com

Nel gruppo B il worker cerca le foto mancanti di carte in tedesco, francese,
italiano, spagnolo, portoghese e inglese sul sito ufficiale
(`assets.pokemon.com`), dove l’indirizzo dell’immagine si ricava da sigla,
lingua e numero (`scripts/official-photos.mjs`). Per ogni set prova alcune
carte con le forme possibili della sigla (SV3.5 → SV3PT5, SM7.5 → SM75) e
riusa quella che risponde; i set assenti dal sito ufficiale si saltano. Usa
solo indirizzi che rispondono con un’immagine e non tocca le carte con una foto
già presente o scelta a mano (fonte `pokemon-com`). Il primo controllo completo
ha trovato circa 6.500 foto (DE 2.177, FR 1.802, PT 857, ES 712, IT 628,
INT 356); `OFFICIAL_PHOTOS: 'off'` lo spegne.

## Rumore del worker (1° dicembre)

Il giro A del 1° dicembre ha preparato 719.038 modifiche (~8 milioni di
scritture stimate) senza contenuto nuovo: date, contatori dei tentativi,
code interne e voci di ricerca solo riformattate. Le modifiche in attesa di
quel giro sono state scartate (workflow «Scarta pubblicazioni in attesa»,
dopo l’analisi del workflow «Analisi pubblicazioni in attesa»). Da allora:

- `collectWorkerChanges` non pubblica gli aggiornamenti che cambiano solo
  `updated_at`, i tag in ordine diverso o testo/vettore/payload derivati delle
  voci di ricerca (`NOISE_FIELDS`);
- le code `catalog_inventory_dirty` e `catalog_export_pending` si pubblicano
  solo per voci il cui contenuto è cambiato (le rimozioni sempre);
- i metadati già controllati si ricontrollano dopo 180 giorni invece di 14.

## Foto di riferimento (2 dicembre, tolte il 4 dicembre)

> **4 dicembre:** una carta mostra solo una foto nella propria lingua; altrimenti il dorso segnaposto. Le foto di riferimento non si creano più (`referenceAllowed` è sempre falso) e il passaggio «A e B · Foto solo nella lingua della carta» (`scripts/clear-reference-photos.mjs`) toglie quelle rimaste in ogni giro di lavoro. INT ed EN sono la stessa lingua (inglese): una foto EN su una carta INT diventa una foto esatta. Il resto di questa sezione descrive com'era prima.

Una carta senza foto esatta prende, se esiste, la foto della stessa stampa in
un’altra lingua (stesso set, numero e Pokémon; prima EN/INT, poi JP per le
stampe asiatiche) come **foto di riferimento**: `image_status='placeholder'`,
`image_source='reference:<lingua>'`. Il sito la mostra con l’etichetta
«Riferimento · <lingua>»; non conta come foto nei totali, nei filtri,
nell’inventario né nell’esportazione verso ricercaDB, e viene sostituita dalla
foto esatta appena una fonte la trova. Lo step «Dati dalle gemelle» la scrive;
non tocca mai foto scelte a mano o foto di altro tipo. Approvato dall’utente.

## Foto da TCGplayer via TCGCSV (2 dicembre)

Per i set che nessun’altra fonte libera copre (set giapponesi vecchi e promo,
McDonald’s, kit allenatore, Classic Collection) lo step «Foto da TCGplayer
(TCGCSV)» usa il catalogo TCGplayer scaricato da tcgcsv.com (gratuito, «permission
is implicit»; le immagini restano di TCGplayer e il sito le mostra con fonte
`tcgplayer`). `data/tcgplayer-groups.json` abbina 225 nostri set ai gruppi
TCGplayer (`scripts/build-tcgplayer-groups.mjs`: gruppo tenuto solo se almeno il
60% dei Pokémon coincide per numero e specie, preferendo il gruppo con la stessa
sigla e i McDonald’s dello stesso anno). Foto esatta per carte giapponesi da
gruppi giapponesi e inglesi/INT da gruppi inglesi; per le altre lingue foto di
riferimento etichettata. Stima sulla copia del 26/11: ~2.290 esatte e ~3.550 di
riferimento (parte già coperte dalle gemelle). `TCGPLAYER_PHOTOS: 'off'` lo spegne.

## Pagine del sito (2 dicembre 2026)

Per semplificare la consultazione sono state tolte quattro pagine:

- `/varianti`: andava in errore dopo 30 secondi su Turso e ogni apertura leggeva tutte le stampe.
- `/mancanti`: il vecchio strumento manuale per cercare foto, sostituito dai passi automatici del worker.
- `/automazione` e `/copertura`: pagine tecniche di controllo, ricaricate ogni 2–15 secondi; il lavoro si segue dai log di GitHub Actions e dai workflow di sola lettura.

I vecchi indirizzi rimandano alla pagina più vicina (`next.config.mjs`). Le funzioni pubbliche `catalog_variant_coverage`, `catalog_coverage_report`, `catalog_coverage_audit_report` e `catalog_cross_source_report`, usate solo da quelle pagine, non sono più esposte dall'API del sito. Il menu ora è: Catalogo, Senza foto, Identifica, Completezza, Simboli, Confezioni.

## Fine del riempimento (3 dicembre)

Il riempimento veloce (turni fino a 700.000 scritture stimate, nuovo lavoro ogni 20 minuti) è stato chiuso alle 19:00 UTC del 3 dicembre invece che il 5: le quattro fonti di foto non trovavano più niente di nuovo. Da lì valgono le regole normali: nuovo lavoro una volta al giorno (`WORK_INTERVAL_MINUTES`), quota di scritture distribuita sul mese, soglia di arresto all'80%. Lo stesso giorno `source_updated_at` dell'inventario è diventato rumore (`NOISE_FIELDS`): prima ogni giro B riscriveva circa 18.500 righe uguali.

## TCGplayer: abbinamento verificato e McDonald's (3 dicembre)

- **Giapponesi vintage** (e-Card, VS, web, PCG, ADV, Neo, set base): i nomi presi da TCGdex sono traduzioni automatiche illeggibili, quindi l'abbinamento per specie falliva. `matchVerified` usa i dati della carta salvati nella voce di ricerca (`source_payload` di TCGdex):
  - nei set numerati servono stesso numero e stesso totale stampato ("084/128"), con PS e tipo non in conflitto; se esistono varianti, vince la stampa normale;
  - nei set senza numeri (Neo, set base) servono PS, tipo, stadio e rarità insieme, unici sia da noi sia su TCGplayer.

  Sui dati reali gli abbinamenti sono 862, controllati a campione senza errori. Aggiunto ADV1@JP (gruppo "ADV Expansion Pack").
- **McDonald's inglesi:** il nostro set `MCDONALDS COLLECTION@EN` raccoglie tutti gli anni. La voce `groups` elenca tutti i gruppi McDonald's di TCGplayer, e `matchDenominator` abbina nome e numero stampato "n/totale". La versione olografica usa la stessa immagine della normale, come su TCGplayer. Sui dati reali sono 82 su 82.
- **Non coperte:** le McDonald's francesi (2018 europeo e 2019 da 40 carte) non sono su TCGplayer. Pokécardex le ha, ma il suo `robots.txt` vieta la raccolta automatica agli agenti AI, quindi non viene usato. Bulbagarden Archives risponde con una verifica Cloudflare e ha soprattutto scansioni inglesi.

## Niente foto giapponesi sulle carte cinesi semplificate (4 dicembre)

Il 2 dicembre è stato deciso che le carte in cinese semplificato (`CHN`) non mostrano la foto dell'edizione giapponese. Il passo delle gemelle però ne aveva già assegnate 1.040.

`REFUSED_REFERENCES` in `src/lib/reference-photo.mjs` raccoglieva le lingue di riferimento rifiutate (`CHN` ← `JP`; sostituito la sera stessa dal divieto di tutte le foto di riferimento, vedi sopra):
- **gemelle:** non assegnano più quelle foto e tolgono quelle già presenti (`plan.cleared`), così le carte tornano al dorso segnaposto;
- **TCGplayer:** non crea quei riferimenti dai gruppi giapponesi.

Le foto di riferimento dal cinese tradizionale erano rimaste: dalla sera del 4 dicembre si tolgono anche quelle.

## Doppioni tra fonti con sigle diverse (4 dicembre, non ancora applicato)

L'unione del 26 novembre cercava le copie con la stessa sigla. Restano le copie di Limitless, PkmnCards, Pokumon e dei siti ufficiali asiatici che le fonti scrivono con sigle diverse (per esempio `AOR@IT` e `XY7@IT`, `UF@EN` ed `EX10@INT`) o con nomi in un'altra scrittura.

- **Elenco verificato.** `data/doppioni-verificati.csv.gz`: 87.084 copie in 85.643 gruppi, generato da `scripts/build-verified-duplicates.py` (regole nel commento del file). Stessa lingua, stessa espansione tramite `espansioni.json` di ricercaDB, stesso numero e Pokémon, una carta per fonte, niente segni di variante, stessa forma del nome. Le 315 corrispondenze fra sigle diverse sono state controllate una per una, più un campione di 44 gruppi con le foto affiancate. Esclusi: 517 gruppi con forma del nome diversa (ex, Mega, V…), 328 con due carte della stessa fonte, 327 con la foto da spostare (il caso Rocket's Mewtwo *Winner* mostra che va guardato a parte), 121 con totali diversi, 76 con carte storiche, 10 con varianti o numeri incoerenti.
- **Unione.** `db/catalog-merge-verified.sql` ricontrolla ogni coppia sulle righe vive (identificativo della fonte invariato, fonte di supporto, variante da identificare, nessuna modifica manuale su carta, voci, inventario o confezioni, nessuna foto da spostare). Poi fa le stesse operazioni del 26 novembre: voci, inventario e confezioni passano alla carta tenuta, la copia viene tolta. La sessione si dichiara automatica (`x-catalog-write-mode`), quindi l'unione non riempie la cronologia manuale.
- **Perché è rimandata.** Su Turso costa circa 6 milioni di righe scritte: circa 20 per ogni voce spostata o tolta, per gli indici, il testo e i tag. Con il file, come il 26 novembre, non costa scritture. Però il nuovo database (circa 3 GB) non sta accanto a quello attuale (3,4 GB) nei 5 GB gratuiti, quindi andrebbe prima cancellato quello in uso, con il sito fermo fino al cambio su Vercel. Il 4 dicembre si è scelto di aspettare. L'elenco può essere rigenerato prima di applicarlo, e lo script salta comunque le coppie non più valide.

## Foto da altre fonti (5 dicembre)

Per le carte che mostrano ancora il dorso, il passaggio «A e B · Foto da altre fonti» (`scripts/apply-extra-photos.mjs`) mette le foto esatte trovate su altri siti, dall'elenco controllato `data/foto-altre-fonti.json.gz` (3.480 carte). Le immagini restano sui siti di origine, come quelle di TCGplayer.

| Fonte | Carte | Lingua | Come sono state abbinate |
|---|---|---|---|
| Sito ufficiale coreano (`pokemoncard.co.kr`) | 433 | KOR | Stesso set e numero del file ufficiale (S12a, SV2a, M6a). Comprende 30 carte M6a che avevano la foto di un'altra carta (numero spostato di 113): quelle si correggono solo se hanno ancora la foto sbagliata. |
| Poképédia | 985 | FR, JP | File con il numero della carta e pagina della carta con lo stesso nome o Pokémon: kit allenatore, McDonald's 2011–2024, promo DP/HGSS/SM/SV, EX Forces Cachées, collezioni classiche di Célébrations e 30e Anniversaire (per nome), set giapponesi PMCG e ★VS, promo XY-P solo dove numero e nome coincidono con l'elenco ufficiale. |
| Bisafans | 1.918 | DE | Tabelle dei set (numero, nome tedesco, scansione): Base, Neo, e-card, EX, promo Wizards/SM/SWSH, McDonald's 2019–2024. |
| WikiDex | 144 | ES | Set Base e Neo Génesis: dalla lista del set alla pagina della carta (solo pagine `/wiki/`, come chiede il robots.txt) e alla sua immagine. |

Controlli fatti prima di scrivere l'elenco:

- **Lingua.** Fogli di confronto per ogni set di ogni fonte; per Bisafans e WikiDex anche il testo letto con l'OCR su tutte le scansioni e, per quelle che non risultavano nella lingua giusta, un controllo a occhio. Tolte 9 scansioni inglesi e 3 giapponesi che Bisafans usa al posto di quelle tedesche mancanti, e 3 inglesi di WikiDex. Alcune carte vecchie sono scansioni della prima edizione (timbro «1. Auflage»/«Edición 1»): per questi set il catalogo non distingue le edizioni.
- **Stessa carta.** Ogni scansione di Bisafans e WikiDex è confrontata con la foto della stessa carta in un'altra lingua (punti dell'illustrazione, SIFT). Tolte 2 carte con le immagini scambiate sul sito (EX Delta Species 4 e 5), 2 dorsi e le 8 McDonald's 2011 capovolte.
- **Collegamenti.** Tutti gli indirizzi rispondono con un'immagine; il passaggio li ricontrolla comunque prima di scrivere e scarta il dorso di Bisafans (sempre lo stesso file, 106.765 byte).

Regole del passaggio: scrive solo su carte ancora senza foto (`missing` o `placeholder`), con stessa sigla, numero e identificativo della fonte, e senza foto scelta a mano; `image_source` dice da dove viene (`pokemon-korea`, `pokepedia`, `bisafans`, `wikidex`). Gira in ogni giro di lavoro prima di «Foto solo nella lingua della carta», quindi una foto di riferimento ancora presente diventa direttamente una foto esatta. Le carte già sistemate non costano altre scritture; `EXTRA_PHOTOS=off` lo spegne.

Restano senza fonte: le promo giapponesi XY-P, SM-P e S-P con numeri del catalogo che non corrispondono all'elenco ufficiale (es. la XY-P 25 è Slurpuff, non Muscle Band), i primi set EX tedeschi dove Bisafans ha solo il dorso, gli altri set spagnoli (su WikiDex le scansioni sono inglesi), le carte italiane, le cinesi semplificate.
