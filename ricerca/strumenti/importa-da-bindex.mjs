// 17/12/2026 (deciso con Claudio): porta nel riferimento Bindex del catalogo le espansioni che Bindex ha
// e il catalogo no (aggiunte direttamente a Bindex dopo il caricamento iniziale: SV7@JP, SV8@JP, TK5…).
// Legge Bindex con la chiave pubblica (anon), scrive nella copia del catalogo del job (PostgREST locale)
// con le stesse regole di scripts/prepare-bindex-reference.mjs. Non tocca le espansioni che il catalogo
// ha già. MODO=prova conta soltanto; MODO=importa scrive (poi turso-worker-finish pubblica).
import {createClient} from '@supabase/supabase-js'
import {referenceTags} from '../../scripts/bindex-identity.mjs'

const bindex=createClient('https://xpfibrzsffurdlypxnrw.supabase.co',process.env.BINDEX_ANON_KEY,{auth:{persistSession:false}})
const db=createClient(process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}})
const check=async q=>{const{data,error}=await q;if(error)throw Error(error.message);return data}
const tutte=async b=>{const out=[];for(let o=0;;o+=1000){const p=await check(b().range(o,o+999));out.push(...p);if(p.length<1000)return out}}
const modo=process.env.MODO||'prova'

const setsB=await tutte(()=>bindex.from('set_espansioni').select('sigla,tcgdex_id,nome,carte_base,carte_totali,data_uscita,lingua').order('sigla'))
const noti=new Set((await tutte(()=>db.from('set_espansioni').select('sigla').order('sigla'))).map(s=>s.sigla))
const nuovi=setsB.filter(s=>!noti.has(s.sigla))
const righe=[]
for(const s of nuovi){
 const carte=await tutte(()=>bindex.from('set_carte').select('sigla,numero,variante,nome,rarita,codice,cardmarket_id,cardmarket_url,immagine').eq('sigla',s.sigla).order('numero').order('variante'))
 for(const r of carte){
  if(!Number.isInteger(r.numero)||r.numero<1||!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(r.variante))throw Error('Identità non valida: '+r.sigla+' '+r.numero+' '+r.variante)
  let codice=r.codice
  if(!codice&&s.tcgdex_id&&s.lingua==='INT')codice=r.sigla+' '+String(r.numero).padStart(3,'0')
  if(codice&&!/^[A-Z0-9][A-Z0-9.-]*( [A-Z0-9]+)?$/.test(codice))throw Error('Codice non valido: '+codice)
  let url=null
  if(r.cardmarket_url){const u=new URL(r.cardmarket_url);u.search='';u.hash='';if(u.origin!=='https://www.cardmarket.com'||!u.pathname.startsWith('/it/Pokemon/Products/'))throw Error('Pagina non valida: '+r.cardmarket_url);url=u.href}
  righe.push({...r,codice,cardmarket_url:url,tag:referenceTags(r),immagine_hd:null,immagine_verificata:false,eliminata:false})
 }
}
console.log(JSON.stringify({modo,espansioni_bindex:setsB.length,espansioni_catalogo:noti.size,nuove:nuovi.map(s=>s.sigla+' ('+s.lingua+')'),carte_nuove:righe.length,con_prodotto:righe.filter(r=>r.cardmarket_id).length}))
if(modo==='importa'&&nuovi.length){
 const ins=nuovi.map(({sigla,tcgdex_id,nome,carte_base,carte_totali,data_uscita,lingua})=>({sigla,tcgdex_id,nome,carte_base,carte_totali,data_uscita,lingua}))
 await check(db.from('set_espansioni').insert(ins))
 for(let i=0;i<righe.length;i+=500)await check(db.from('set_carte').insert(righe.slice(i,i+500)))
 console.log(JSON.stringify({scritte_espansioni:ins.length,scritte_carte:righe.length}))
}
