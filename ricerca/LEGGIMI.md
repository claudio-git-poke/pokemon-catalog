# File di ricerca per Bindex e ricercaDB

Dal 16 dicembre 2026 i file che usano la ricerca carte di Bindex e la pagina ricercaDB li prepara
il catalogo, non più ricercaDB leggendo da Turso.

- **Quando:** alla fine di ogni turno di lavoro pubblicato del worker (`turso-worker.yml`, passo
  "File di ricerca per Bindex"), dalla copia del catalogo già ricaricata in quel turno: nessuna
  lettura in più su Turso. Se il worker salta il turno, i file restano quelli di prima (il catalogo
  non è cambiato).
- **Dove:** release `ricerca-dati` di questo repository: `ricerca-dati.tar.gz` (tutto) e
  `versione.json` (data e conteggi, per capire se è cambiato).
- **Cosa c'è nel pacchetto:**
  - `akinator.bin.gz`: indice di tutte le carte (stesso formato AKN2 di ricercaDB);
  - `dettagli/<n>.json`: per ogni espansione dell'indice (`n` = posizione nel dizionario `set`),
    le voci del catalogo delle sue carte con foto, link e ID Cardmarket, rarità e, se c'è, la terna
    Bindex `bx` = `SIGLA|NUMERO|VARIANTE` (da `catalog_export_links`). La pagina scarica solo i
    pezzi delle carte che mostra;
  - `simboli-catalogo.json`: simboli di `catalog_visual_assets` per i menu;
  - `bindex-copia.json` (dal 16/12, fase 5): `set_espansioni` e `set_carte` del contratto bindex-v1,
    le stesse righe di `/api/bindex/changes`. Bindex le pubblica col suo sito e il suo database le
    confronta e copia da lì: nessuna lettura su Turso e nessuna chiave da dare a GitHub;
  - `versione.json`.
- **Prova a mano:** workflow `file-ricerca.yml`. Ricarica il catalogo con un token di sola lettura
  (5-6 milioni di letture, nessuna scrittura) e pubblica i file. Da usare solo per prove.

Programmi: `strumenti/prepara-ricerca.py` (copia di `aggiorna-akinator.py` di ricercaDB che legge
dal PostgREST locale), `strumenti/pubblica-file-ricerca.sh`, `strumenti/ripristino-sola-lettura.mjs`.
`specie.json` ed `espansioni.json` sono copie di quelli di ricercaDB: se cambiano là, vanno
ricopiati qui.
