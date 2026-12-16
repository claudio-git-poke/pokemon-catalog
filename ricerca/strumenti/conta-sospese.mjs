// Fase 5 (17/12/2026): perché tante stampe restano "in sospeso" per Bindex (catalog_export_pending)?
// Solo conteggi, con un token Turso di SOLA LETTURA: circa una lettura per riga in sospeso più una per
// la sua voce (qualche centinaio di migliaia, lo 0,1% del mese). Nessuna scrittura.
import {connectCatalogDatabase} from '../../scripts/turso-worker-runtime.mjs'
import {safeTursoError} from '../../scripts/turso-client.mjs'

const domande = {
  per_motivo: `SELECT reason AS motivo, COUNT(*) AS quante FROM catalog_export_pending GROUP BY reason ORDER BY quante DESC`,
  per_motivo_e_lingua: `SELECT p.reason AS motivo, e.language AS lingua, COUNT(*) AS quante
     FROM catalog_export_pending p LEFT JOIN catalog_search_entries e ON e.entry_key = p.entry_key
     GROUP BY p.reason, e.language ORDER BY quante DESC LIMIT 60`,
  europee_per_set: `SELECT p.reason AS motivo, e.set_code AS sigla, COUNT(*) AS quante
     FROM catalog_export_pending p JOIN catalog_search_entries e ON e.entry_key = p.entry_key
     WHERE e.language IN ('INT','EN','IT','FR','DE','ES','PT','NL','PL','RU')
     GROUP BY p.reason, e.set_code ORDER BY quante DESC LIMIT 60`,
  esempi_europee: `SELECT p.reason AS motivo, e.entry_key, e.name AS nome, e.set_code AS sigla, e.collector_number AS numero, e.language AS lingua
     FROM catalog_export_pending p JOIN catalog_search_entries e ON e.entry_key = p.entry_key
     WHERE e.language IN ('INT','EN','IT','FR','DE','ES','PT','NL','PL','RU') LIMIT 40`,
}

let client, uscita = 0
try {
  ({client} = await connectCatalogDatabase(process.env, {authorization: 'read-only'}))
  for (const [nome, sql] of Object.entries(domande)) {
    const r = await client.execute(sql)
    console.log('\n=== ' + nome + ' (' + r.rows.length + ' righe)')
    for (const riga of r.rows) console.log(JSON.stringify(Object.fromEntries(r.columns.map(c => [c, riga[c]]))))
  }
} catch (error) { console.error(safeTursoError(error)); uscita = 1 }
finally { client?.close(); process.exitCode = uscita }
