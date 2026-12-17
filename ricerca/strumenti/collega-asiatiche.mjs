// Giro a mano (17/12/2026): collega a Bindex le stampe asiatiche in sospeso con la regola
// resolveAsian di scripts/bindex-identity.mjs (espansione + lingua + numero stampato).
// Lavora sulla copia del catalogo nel PostgreSQL del job (PostgREST locale): passa a
// publishBindex SOLO le stampe che la regola collega, così le altre non vengono riscritte.
// MODO=prova conta soltanto; MODO=collega scrive nella copia (poi turso-worker-finish pubblica).
import {createClient} from '@supabase/supabase-js'
import {resolvePublication} from '../../scripts/bindex-identity.mjs'
import {publishBindex} from '../../scripts/publish-bindex.mjs'

const db=createClient(process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}})
const check=async q=>{const{data,error}=await q;if(error)throw Error(error.message);return data}
const tutte=async(build)=>{const out=[];for(let o=0;;o+=1000){const p=await check(build().range(o,o+999));out.push(...p);if(p.length<1000)return out}}
const modo=process.env.MODO||'prova'

const sets=await check(db.from('set_espansioni').select('*').order('sigla'))
const rows=await tutte(()=>db.from('set_carte').select('*').order('sigla').order('numero').order('variante'))
const chiavi=(await tutte(()=>db.from('catalog_export_pending').select('entry_key').eq('reason','asian_ordinal_requires_verified_page').order('entry_key'))).map(r=>r.entry_key)
const esiti={},collegate=[],perTerna=new Map(),perSet=new Map(),mancanti=new Map()
for(let i=0;i<chiavi.length;i+=300){
 const entries=await check(db.from('catalog_search_entries').select('*').in('entry_key',chiavi.slice(i,i+300)))
 for(const e of entries){
  const r=resolvePublication(e,null,sets,rows)
  const k=r.reason||r.method;esiti[k]=(esiti[k]||0)+1
  if(r.reason==='asian_set_not_in_bindex'){
   const m=String(e.set_code).split('@')[0]+'|'+e.language
   if(!mancanti.has(m))mancanti.set(m,{codice:String(e.set_code).split('@')[0],lingua:e.language,nome:e.set_name||null,anno:e.release_year||null,stampe:0,con_prodotto:0,con_numero:0})
   const x=mancanti.get(m);x.stampe++
   if(e.source_payload?.variant?.thirdParty?.cardmarket||e.cardmarket_id)x.con_prodotto++
   if(/\d/.test(String(e.collector_number||'')))x.con_numero++
  }
  if(r.row){
   collegate.push(e)
   const t=r.row.sigla+'|'+r.row.numero+'|'+r.row.variante;perTerna.set(t,(perTerna.get(t)||0)+1)
   perSet.set(r.row.sigla,(perSet.get(r.row.sigla)||0)+1)
  }
 }
}
const doppie=[...perTerna.values()].filter(v=>v>1)
console.log(JSON.stringify({modo,in_sospeso:chiavi.length,righe_bindex:rows.length,esiti,collegate:collegate.length,terne_diverse:perTerna.size,terne_con_piu_stampe:doppie.length,stampe_su_terne_condivise:doppie.reduce((a,b)=>a+b,0)},null,1))
console.log('per espansione:',JSON.stringify(Object.fromEntries([...perSet].sort((a,b)=>b[1]-a[1]).slice(0,30))))
// Fase 5 (17/12): elenco delle espansioni asiatiche che Bindex non ha, per decidere quali aggiungere
console.log('ESPANSIONI_MANCANTI '+JSON.stringify([...mancanti.values()].sort((a,b)=>b.stampe-a.stampe)))
if(modo==='collega'){
 let pubblicate=0,sospese=0
 for(let i=0;i<collegate.length;i+=100){const r=await publishBindex({db,entryBatch:collegate.slice(i,i+100),limit:100,log:()=>{}});pubblicate+=r.published;sospese+=r.pending}
 console.log(JSON.stringify({pubblicate,sospese}))
}
