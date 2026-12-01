// Official card images of pokemon.com (assets.pokemon.com) for cards without a
// photo in English, German, French, Italian, Spanish and Portuguese. The image
// address is predictable from set code, language and printed number, but the
// set code is written differently from set to set (SV01, SV3PT5, SWSH45,
// SM115): for each set a few cards are tried with every form, the form that
// answers is kept for the rest of the set, and a set where none answers is
// skipped. Only an address that answers with an image is used, and only for a
// card still without a photo and without a manual photo choice.
import {createClient} from '@supabase/supabase-js'

export const LANGS={DE:['cms2-de-de','DE'],FR:['cms2-fr-fr','FR'],IT:['cms2-it-it','IT'],ES:['cms2-es-es','ES'],PT:['cms2-pt-br','PT-BR'],EN:['cms2','EN'],INT:['cms2','EN']}
const MANUAL=['image_url','image_status','image_source']

export function codeForms(sigla){
 const code=String(sigla||'').split('@')[0].toUpperCase().replace(/\s+/g,'')
 const nopad=code.replace(/^([A-Z]+)0+(\d)/,'$1$2')
 const forms=[code,code.replace(/\./g,'PT'),code.replace(/\./g,''),nopad.replace(/\./g,'PT'),nopad.replace(/\./g,''),code.replace(/-/g,'')]
 return [...new Set(forms)].filter(c=>/^[A-Z0-9]+$/.test(c))
}
export function numberForm(card){
 const local=String(card.source_local_id??'').trim().toUpperCase()
 if(/^[A-Z]+\d+$/.test(local))return local
 if(local&&!/^\d+$/.test(local))return null
 const n=Number.parseInt(local||card.numero,10)
 return n>0?String(n):null
}
export function officialUrl(lang,code,number){const [folder,suffix]=LANGS[lang];return `https://assets.pokemon.com/assets/${folder}/img/cards/web/${code}/${code}_${suffix}_${number}.png`}

// Probe cards spread over the set, lowest numbers first: the first cards of a
// set are the ones most often present on the official site.
function probes(group,count){
 const sorted=[...group].sort((a,b)=>(Number.parseInt(numberForm(a),10)||1e9)-(Number.parseInt(numberForm(b),10)||1e9))
 if(sorted.length<=count)return sorted
 const picks=new Set([0,1,Math.floor(sorted.length/2),sorted.length-1].slice(0,count))
 return sorted.filter((_,i)=>picks.has(i))
}

// cards: [{id,sigla,lingua,numero,source_local_id}]; exists(url) -> boolean.
export async function findOfficialPhotos(cards,{exists,deadline=Infinity,clock=Date.now,probeCount=4,concurrency=4}){
 const groups=new Map()
 for(const card of cards){if(!LANGS[card.lingua]||!numberForm(card))continue;const key=`${card.lingua}|${card.sigla}`;if(!groups.has(key))groups.set(key,[]);groups.get(key).push(card)}
 const found=[],stats={sets:groups.size,setsFound:0,checked:0,requests:0,stopped:false}
 const ask=async url=>{stats.requests++;return exists(url)}
 for(const group of groups.values()){
  if(clock()>deadline){stats.stopped=true;break}
  let code=null;const done=new Set()
  for(const card of probes(group,probeCount)){
   done.add(card.id);stats.checked++
   for(const form of codeForms(card.sigla)){const url=officialUrl(card.lingua,form,numberForm(card));if(await ask(url)){code=form;found.push({card,url});break}}
   if(code)break
  }
  if(!code)continue
  stats.setsFound++
  const rest=group.filter(c=>!done.has(c.id))
  for(let i=0;i<rest.length;i+=concurrency){
   if(clock()>deadline){stats.stopped=true;break}
   const slice=rest.slice(i,i+concurrency)
   const hits=await Promise.all(slice.map(async card=>{const url=officialUrl(card.lingua,code,numberForm(card));return await ask(url)?{card,url}:null}))
   stats.checked+=slice.length;found.push(...hits.filter(Boolean))
  }
 }
 return {found,stats}
}

export const officialExists=async url=>{
 const u=new URL(url);if(u.hostname!=='assets.pokemon.com'||u.protocol!=='https:')return false
 for(let attempt=0;attempt<2;attempt++){
  const r=await fetch(u,{method:'HEAD',headers:{'User-Agent':'BindexCatalog/1.0 (+https://github.com/claudio-git-poke/pokemon-catalog)'},signal:AbortSignal.timeout(15000)}).catch(()=>null)
  if(r)return r.status===200&&String(r.headers.get('content-type')||'').startsWith('image/')
 }
 return false
}

async function loadCandidates(db){
 const rows=[];let after=0
 for(;;){
  const {data,error}=await db.from('cards').select('id,sigla,lingua,numero,source_local_id,image_status,manual_overrides').in('image_status',['missing','placeholder']).in('lingua',Object.keys(LANGS)).gt('id',after).order('id').limit(1000)
  if(error)throw Error(error.message)
  rows.push(...data);if(data.length<1000)break;after=data.at(-1).id
 }
 return rows.filter(c=>!MANUAL.some(k=>Object.hasOwn(c.manual_overrides||{},k)))
}

export async function runOfficialPhotos({db,exists=officialExists,minutes=20,log=console.log,clock=Date.now}){
 const deadline=clock()+minutes*60000-5000
 const cards=await loadCandidates(db)
 const {found,stats}=await findOfficialPhotos(cards,{exists,deadline,clock})
 let saved=0
 for(const {card,url} of found){
  const {data,error}=await db.from('cards').update({image_url:url,image_status:'found',image_source:'pokemon-com',image_last_error:null}).eq('id',card.id).in('image_status',['missing','placeholder']).select('id')
  if(error)throw Error(error.message)
  saved+=data.length
 }
 await log(`Foto ufficiali pokemon.com: ${saved} foto aggiunte; ${stats.checked} carte controllate su ${cards.length}, ${stats.setsFound} set su ${stats.sets} presenti sul sito ufficiale${stats.stopped?'; tempo finito, il resto alla prossima esecuzione':''}.`)
 return {...stats,candidates:cards.length,saved}
}

if(import.meta.url===`file://${process.argv[1]}`){
 if(process.env.OFFICIAL_PHOTOS==='off'){console.log('Foto ufficiali spente.');process.exit(0)}
 const db=createClient(process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}})
 console.log(JSON.stringify(await runOfficialPhotos({db,minutes:Number(process.env.OFFICIAL_PHOTOS_MINUTES||20)})))
}
