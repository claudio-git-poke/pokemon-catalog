// Official photos from asia.pokemon-card.com for Traditional Chinese, Thai and
// Indonesian cards without a photo. For every set with missing photos the
// official list is filtered by expansion code, each card page gives its printed
// collector number, and a photo is used only when exactly one official card of
// that set has the card's number (and, when both are known, the same name).
import {createClient} from '@supabase/supabase-js'
import {loadAll} from './run-twin-traits.mjs'

export const LANGS={'CHN-T':'tw',TH:'th',ID:'id'}
const HOST='https://asia.pokemon-card.com'
const MANUAL=['image_url','image_status','image_source']
const clean=value=>String(value||'').replace(/&amp;/g,'&').replace(/\s+/g,'').toLowerCase()

export function parseList(html){
 const ids=[...new Set([...html.matchAll(/card-search\/detail\/(\d+)/g)].map(m=>Number(m[1])))]
 const pages=Number(html.match(/resultTotalPages">\s*\/[^0-9]*(\d+)/)?.[1]||1)
 const codes=[...html.matchAll(/expansionCode" value="([^"]+)"/g)].map(m=>m[1])
 return {ids,pages,codes}
}
export function parseDetail(html){
 const number=html.match(/class="collectorNumber">\s*([^<]+?)\s*</)?.[1]||null
 const name=html.match(/<title>\s*([^<|]+?)\s*\|/)?.[1]||null
 const image=html.match(/https:\/\/asia\.pokemon-card\.com\/[a-z]+\/card-img\/[a-z]{2}\d+\.png/)?.[0]||null
 return {number,name,image}
}
export const printedNumber=value=>{const n=Number.parseInt(String(value||'').split('/')[0],10);return n>0?n:null}

// cards: [{id,sigla,lingua,numero,nome}]; fetchText(url) -> html.
export async function findAsiaPhotos(cards,{fetchText,deadline=Infinity,clock=Date.now,log=()=>{}}){
 const found=[],stats={sets:0,setsOnSite:0,pages:0,details:0,matched:0,ambiguous:0,nameMismatch:0,stopped:false}
 const groups=new Map()
 for(const card of cards){const lang=LANGS[card.lingua];if(!lang)continue;const key=lang+'|'+card.sigla;if(!groups.has(key))groups.set(key,[]);groups.get(key).push(card)}
 stats.sets=groups.size
 const codes={}
 for(const [key,group] of groups){
  if(clock()>deadline){stats.stopped=true;break}
  const [lang,sigla]=key.split('|')
  if(!codes[lang]){const first=parseList(await fetchText(`${HOST}/${lang}/card-search/list/?pageNo=1`));stats.pages++;codes[lang]=new Map(first.codes.map(c=>[c.toUpperCase(),c]))}
  const code=codes[lang].get(sigla.split('@')[0].toUpperCase())
  if(!code)continue
  stats.setsOnSite++
  const ids=[];let pages=1
  for(let page=1;page<=pages&&page<=60;page++){
   if(clock()>deadline){stats.stopped=true;break}
   const list=parseList(await fetchText(`${HOST}/${lang}/card-search/list/?expansionCodes=${encodeURIComponent(code)}&pageNo=${page}`));stats.pages++
   pages=list.pages;ids.push(...list.ids)
  }
  const official=new Map()
  for(const id of [...new Set(ids)]){
   if(clock()>deadline){stats.stopped=true;break}
   const detail=parseDetail(await fetchText(`${HOST}/${lang}/card-search/detail/${id}/`));stats.details++
   const n=printedNumber(detail.number);if(!n||!detail.image)continue
   if(!official.has(n))official.set(n,[]);official.get(n).push({...detail,id})
  }
  for(const card of group){
   const hits=official.get(Number(card.numero))||[]
   if(!hits.length)continue
   // The same card listed twice (a reprint in the same expansion): same number
   // and name on every page, so the first listing is used.
   if(hits.length>1&&new Set(hits.map(h=>clean(h.name))).size!==1){stats.ambiguous++;continue}
   const hit=[...hits].sort((a,b)=>a.id-b.id)[0]
   if(card.nome&&hit.name&&clean(card.nome)!==clean(hit.name)){stats.nameMismatch++;continue}
   found.push({card,url:hit.image});stats.matched++
  }
  await log(`Foto asiatiche ${sigla}: ${official.size} numeri ufficiali, ${found.filter(f=>f.card.sigla===sigla).length} foto su ${group.length} carte.`)
 }
 return {found,stats}
}

export async function runAsiaPhotos({db,fetchText,minutes=20,log=console.log,clock=Date.now}){
 const deadline=clock()+minutes*60000-10000
 const cards=(await loadAll(()=>db.from('cards').select('id,sigla,lingua,numero,nome,manual_overrides').in('image_status',['missing','placeholder']).in('lingua',Object.keys(LANGS)),{key:'id'}))
  .filter(c=>!MANUAL.some(k=>Object.hasOwn(c.manual_overrides||{},k)))
 const {found,stats}=await findAsiaPhotos(cards,{fetchText,deadline,clock,log:()=>{}})
 let saved=0
 for(const {card,url} of found){
  const {data,error}=await db.from('cards').update({image_url:url,image_status:'found',image_source:'pokemon-asia-official',image_last_error:null}).eq('id',card.id).in('image_status',['missing','placeholder']).select('id')
  if(error)throw Error(error.message)
  saved+=data.length
 }
 await log(`Foto dai siti ufficiali asiatici: ${saved} foto aggiunte su ${cards.length} carte senza foto; ${stats.setsOnSite} set su ${stats.sets} presenti sul sito, ${stats.details} schede lette, ${stats.ambiguous} numeri ambigui, ${stats.nameMismatch} nomi diversi scartati${stats.stopped?'; tempo finito, il resto alla prossima esecuzione':''}.`)
 return {...stats,candidates:cards.length,saved}
}

export function politeFetcher({delay=300,timeout=20000}={}){
 let last=0
 return async url=>{
  const u=new URL(url);if(u.origin!==HOST)throw Error('Indirizzo non consentito: '+url)
  const wait=last+delay-Date.now();if(wait>0)await new Promise(r=>setTimeout(r,wait));last=Date.now()
  for(let attempt=1;;attempt++){
   const r=await fetch(u,{headers:{'User-Agent':'BindexCatalog/1.0 (+https://github.com/claudio-git-poke/pokemon-catalog)'},signal:AbortSignal.timeout(timeout)}).catch(error=>({error}))
   if(r.ok)return r.text()
   if(attempt>=3)throw Error(`${url}: ${r.error?String(r.error):'HTTP '+r.status}`)
   await new Promise(res=>setTimeout(res,2000*attempt))
  }
 }
}

if(import.meta.url===`file://${process.argv[1]}`){
 if(process.env.ASIA_PHOTOS==='off'){console.log('Foto asiatiche spente.');process.exit(0)}
 const db=createClient(process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}})
 console.log(JSON.stringify(await runAsiaPhotos({db,fetchText:politeFetcher(),minutes:Number(process.env.ASIA_PHOTOS_MINUTES||20)})))
}
