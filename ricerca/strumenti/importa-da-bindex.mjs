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

// 18/12/2026 (deciso con Claudio): ALLINEA le righe che il catalogo ha già. Bindex è il riferimento:
// quando su una carta Bindex ha un numero di prodotto o una pagina Cardmarket diversi da quelli del
// catalogo (correzioni fatte direttamente in Bindex: sql/181 TK10, 182, 183…), il catalogo prende quelli
// di Bindex; le carte che Bindex ha e il catalogo no (es. le 12 Energie TK10L) entrano. Non tocca mai
// nomi, codici, rarità e foto, non svuota niente e non toglie niente (il catalogo non permette di
// cancellare). Se il numero di prodotto cambia e Bindex non ha la pagina, la pagina diventa il link
// ?idProduct= di quel numero (così pagina e numero restano della stessa carta).
// In prova conta soltanto; in importa scrive solo se le righe da cambiare sono al massimo MASSIMO_ALLINEA.
const tettoAllinea=Number(process.env.MASSIMO_ALLINEA||3000)
const sigleCatalogo=new Set((await tutte(()=>db.from('set_espansioni').select('sigla').order('sigla'))).map(s=>s.sigla))
const chiave=r=>r.sigla+'|'+r.numero+'|'+r.variante
const tuttiB=await tutte(()=>bindex.from('set_carte').select('sigla,numero,variante,nome,rarita,codice,cardmarket_id,cardmarket_url,immagine').order('sigla').order('numero').order('variante'))
const tuttiC=new Map((await tutte(()=>db.from('set_carte').select('sigla,numero,variante,cardmarket_id,cardmarket_url').order('sigla').order('numero').order('variante'))).map(r=>[chiave(r),r]))
const pagina=u=>{if(!u)return null;const x=new URL(u);x.search='';x.hash='';if(x.origin!=='https://www.cardmarket.com'||!x.pathname.startsWith('/it/Pokemon/Products/'))throw Error('Pagina non valida: '+u);return x.href}
const setInfo=new Map(setsB.map(s=>[s.sigla,s]))
const nuoveRighe=[],cambi=[]
for(const b of tuttiB){
 if(!sigleCatalogo.has(b.sigla))continue // espansioni nuove: già gestite sopra
 const url=pagina(b.cardmarket_url),c=tuttiC.get(chiave(b))
 if(!c){
  if(!Number.isInteger(b.numero)||b.numero<1||!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(b.variante))throw Error('Identità non valida: '+chiave(b))
  let codice=b.codice;const s=setInfo.get(b.sigla)
  if(!codice&&s?.tcgdex_id&&s.lingua==='INT')codice=b.sigla+' '+String(b.numero).padStart(3,'0')
  if(codice&&!/^[A-Z0-9][A-Z0-9.-]*( [A-Z0-9]+)?$/.test(codice))throw Error('Codice non valido: '+codice)
  nuoveRighe.push({...b,codice,cardmarket_url:url,tag:referenceTags(b),immagine_hd:null,immagine_verificata:false,eliminata:false});continue
 }
 const patch={}
 if(b.cardmarket_id&&b.cardmarket_id!==c.cardmarket_id)patch.cardmarket_id=b.cardmarket_id
 if(url&&url!==c.cardmarket_url)patch.cardmarket_url=url
 else if(patch.cardmarket_id&&!url)patch.cardmarket_url='https://www.cardmarket.com/it/Pokemon/Products?idProduct='+patch.cardmarket_id
 if(Object.keys(patch).length)cambi.push({sigla:b.sigla,numero:b.numero,variante:b.variante,prima:{id:c.cardmarket_id,url:c.cardmarket_url},patch})
}
const perSigla={};for(const x of cambi)perSigla[x.sigla]=(perSigla[x.sigla]||0)+1
console.log(JSON.stringify({allinea:modo,righe_bindex:tuttiB.length,righe_catalogo:tuttiC.size,righe_nuove:nuoveRighe.length,
 nuove_per_sigla:nuoveRighe.reduce((a,r)=>(a[r.sigla]=(a[r.sigla]||0)+1,a),{}),
 righe_da_cambiare:cambi.length,solo_id:cambi.filter(x=>x.patch.cardmarket_id&&!x.prima.id).length,
 id_diversi:cambi.filter(x=>x.patch.cardmarket_id&&x.prima.id).length,solo_pagina:cambi.filter(x=>!x.patch.cardmarket_id).length,
 per_sigla:perSigla,scritture_stimate:(cambi.length+nuoveRighe.length)*8}))
for(const x of cambi.filter(x=>x.patch.cardmarket_id&&x.prima.id).slice(0,40))console.log('ID DIVERSO',JSON.stringify(x))
for(const x of cambi.filter(x=>!x.patch.cardmarket_id).slice(0,15))console.log('PAGINA',JSON.stringify(x))
if(modo==='importa'){
 if(cambi.length+nuoveRighe.length>tettoAllinea){console.log('ALLINEA FERMO: '+(cambi.length+nuoveRighe.length)+' righe oltre il tetto '+tettoAllinea)}
 else{
  for(let i=0;i<nuoveRighe.length;i+=500)await check(db.from('set_carte').insert(nuoveRighe.slice(i,i+500)))
  for(const x of cambi)await check(db.from('set_carte').update(x.patch).eq('sigla',x.sigla).eq('numero',x.numero).eq('variante',x.variante))
  console.log(JSON.stringify({allineate:cambi.length,inserite:nuoveRighe.length}))
 }
}
