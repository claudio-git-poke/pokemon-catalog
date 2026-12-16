// Fase 5 (17/12/2026), PROVA SENZA SCRIVERE: le 74 mila stampe asiatiche "in sospeso" per Bindex
// (asian_ordinal_requires_verified_page) si potrebbero collegare usando il codice di Bindex?
// Nei set asiatici Bindex numera con la posizione della pagina Cardmarket e scrive il numero stampato
// nel codice ("S8B 280"): stessa espansione + stessa lingua + stesso numero stampato = stessa carta.
// Letture: Turso con token di SOLA LETTURA (circa 2 per stampa: ~150 mila, lo 0,03% del mese);
// Bindex con la chiave pubblica. Nessuna scrittura da nessuna parte: stampa solo i conteggi.
import {readFile} from 'node:fs/promises'
import {connectCatalogDatabase} from '../../scripts/turso-worker-runtime.mjs'
import {safeTursoError} from '../../scripts/turso-client.mjs'

const BINDEX = 'https://xpfibrzsffurdlypxnrw.supabase.co/rest/v1/set_carte'
const LINGUA = {JP: 'JP', JA: 'JP', KOR: 'KOR', KO: 'KOR', CHN: 'CHN', ZH: 'CHN', 'ZH-CN': 'CHN', 'CHN-T': 'CHN-T', 'ZH-T': 'CHN-T', 'ZH-TW': 'CHN-T'}
const numero = s => String(s ?? '').replace(/\D/g, '').replace(/^0+(?=\d)/, '')

async function bindexAsiatiche(chiave) {
  const righe = []
  for (let da = 0; ; da += 1000) {
    const r = await fetch(`${BINDEX}?select=sigla,numero,variante,codice&sigla=like.*%40*&order=sigla,numero,variante&offset=${da}&limit=1000`,
      {headers: {apikey: chiave, Authorization: 'Bearer ' + chiave}})
    if (!r.ok) throw Error('Bindex: HTTP ' + r.status)
    const pagina = await r.json()
    righe.push(...pagina)
    if (pagina.length < 1000) return righe
  }
}

let client, uscita = 0
try {
  const chiave = process.env.BINDEX_ANON_KEY
  if (!chiave) throw Error('manca BINDEX_ANON_KEY (chiave pubblica di Bindex)')
  const bx = await bindexAsiatiche(chiave)
  // (codice espansione, lingua, numero stampato) → terne di Bindex
  const mappa = new Map(), setBindex = new Set()
  for (const r of bx) {
    const [pref, lingua] = r.sigla.split('@')
    setBindex.add(pref.toUpperCase() + '|' + lingua)
    const n = numero((r.codice || '').split(' ').pop())
    if (!n) continue
    const k = pref.toUpperCase() + '|' + lingua + '|' + n
    if (!mappa.has(k)) mappa.set(k, [])
    mappa.get(k).push(r)
  }
  // alias delle espansioni (stessa tabella della pagina di ricerca)
  const alias = new Map()
  for (const e of JSON.parse(await readFile(new URL('../espansioni.json', import.meta.url), 'utf8'))) {
    const codici = [e.code, e.abbr, ...(e.codes || [])].filter(Boolean).map(c => String(c).toUpperCase())
    for (const c of codici) { if (!alias.has(c)) alias.set(c, new Set()); codici.forEach(x => alias.get(c).add(x)) }
  }

  ;({client} = await connectCatalogDatabase(process.env, {authorization: 'read-only'}))
  const chiavi = []
  for (let dopo = ''; ;) {
    const r = await client.execute({sql: `SELECT entry_key FROM catalog_export_pending WHERE reason = 'asian_ordinal_requires_verified_page' AND entry_key > ? ORDER BY entry_key LIMIT 2000`, args: [dopo]})
    chiavi.push(...r.rows.map(x => String(x.entry_key)))
    if (r.rows.length < 2000) break
    dopo = String(r.rows[r.rows.length - 1].entry_key)
  }
  const esiti = {unica: 0, piu_versioni: 0, lingua_non_in_bindex: 0, espansione_non_in_bindex: 0, numero_non_in_bindex: 0, senza_numero: 0}
  const perSet = new Map(), esempi = [], lingueFuori = new Map()
  for (let i = 0; i < chiavi.length; i += 400) {
    const parte = chiavi.slice(i, i + 400)
    const r = await client.execute({sql: `SELECT entry_key, name, set_code, language, collector_number FROM catalog_search_entries WHERE entry_key IN (${parte.map(() => '?').join(',')})`, args: parte})
    for (const e of r.rows) {
      const lingua = LINGUA[String(e.language || '').toUpperCase()]
      const n = numero(e.collector_number)
      let esito
      if (!lingua) { esito = 'lingua_non_in_bindex'; lingueFuori.set(String(e.language), (lingueFuori.get(String(e.language)) || 0) + 1) }
      else if (!n) esito = 'senza_numero'
      else {
        // nel catalogo il codice delle asiatiche ha già la lingua ("SV4A@JP"): la tolgo
        const base = String(e.set_code || '').toUpperCase().split('@')[0]
        const codici = [...new Set([base, ...(alias.get(base) || [])])]
        const conSet = codici.filter(c => setBindex.has(c + '|' + lingua))
        if (!conSet.length) esito = 'espansione_non_in_bindex'
        else {
          const trovate = conSet.flatMap(c => mappa.get(c + '|' + lingua + '|' + n) || [])
          esito = !trovate.length ? 'numero_non_in_bindex' : trovate.length === 1 ? 'unica' : 'piu_versioni'
          if (esito === 'unica' && esempi.length < 15) esempi.push(`${e.name} ${e.set_code} ${e.collector_number} ${e.language} → ${trovate[0].sigla} ${trovate[0].numero} ${trovate[0].variante} (${trovate[0].codice})`)
        }
      }
      esiti[esito]++
      const k = String(e.set_code) + '·' + e.language + '·' + esito
      perSet.set(k, (perSet.get(k) || 0) + 1)
    }
  }
  console.log('stampe asiatiche in sospeso lette:', chiavi.length, '· righe asiatiche in Bindex:', bx.length)
  console.log(JSON.stringify(esiti, null, 1))
  console.log('\nespansioni con più stampe collegabili (unica):')
  ;[...perSet].filter(([k]) => k.endsWith('·unica')).sort((a, b) => b[1] - a[1]).slice(0, 25).forEach(([k, v]) => console.log('  ' + k + ': ' + v))
  console.log('\nespansioni più grandi che Bindex non ha:')
  ;[...perSet].filter(([k]) => k.endsWith('·espansione_non_in_bindex')).sort((a, b) => b[1] - a[1]).slice(0, 15).forEach(([k, v]) => console.log('  ' + k + ': ' + v))
  console.log('\nlingue che Bindex non ha:', JSON.stringify(Object.fromEntries(lingueFuori)))
  console.log('\nespansioni con più versioni per lo stesso numero:')
  ;[...perSet].filter(([k]) => k.endsWith('·piu_versioni')).sort((a, b) => b[1] - a[1]).slice(0, 10).forEach(([k, v]) => console.log('  ' + k + ': ' + v))
  console.log('\nesempi di collegamenti:'); esempi.forEach(x => console.log('  ' + x))
} catch (error) { console.error(safeTursoError(error)); uscita = 1 }
finally { client?.close(); process.exitCode = uscita }
