// Worker step (every work run): exact photos found on other sites for cards
// that still show the card back (decision of 5 December 2026). The list in
// data/foto-altre-fonti.json.gz was built and checked offline: same set, same
// number, same name or Pokémon, the card's own language (looked at set by set),
// and the same artwork as the photo of the card in another language.
//  - pokemon-korea: official Korean site (pokemoncard.co.kr)
//  - pokepedia:     Poképédia (French cards, Japanese PMCG/VS/XY-P cards)
//  - bisafans:      Bisafans (German cards)
//  - wikidex:       WikiDex (Spanish cards)
// A photo is written only while the card has no photo (missing or placeholder),
// is still the same card (set, number, source id) and nobody chose its photo by
// hand. An entry with "replace" also corrects a known wrong photo (Korean M6a:
// the photo of another card number). Every image is checked live first.
// DRY_RUN=true only counts.
import {readFileSync} from 'node:fs'
import {gunzipSync} from 'node:zlib'
import {createClient} from '@supabase/supabase-js'
import {loadAll,retry} from './run-twin-traits.mjs'

export const SOURCES={'pokemon-korea':'Corea (sito ufficiale)',pokepedia:'Poképédia',bisafans:'Bisafans',wikidex:'WikiDex'}
const MANUAL=['image_url','image_status','image_source']
const WAITING=['missing','placeholder']
// Bisafans shows a card back where it has no scan: always the same file.
export const PLACEHOLDER_SIZES=new Set([106765])

export function loadExtraPhotos(file=new URL('../data/foto-altre-fonti.json.gz',import.meta.url)){
 return JSON.parse(gunzipSync(readFileSync(file)).toString('utf8')).photos
}

export function planExtraPhotos(entries,cards){
 const byId=new Map(cards.map(c=>[c.id,c]))
 const apply=[],skipped={gone:0,changed:0,manual:0,done:0}
 for(const entry of entries){
  const card=byId.get(entry.id)
  if(!card){skipped.gone++;continue}
  if(card.sigla!==entry.sigla||Number(card.numero)!==Number(entry.numero)||(card.source_uid??null)!==(entry.uid??null)){skipped.changed++;continue}
  if(MANUAL.some(k=>Object.hasOwn(card.manual_overrides||{},k))){skipped.manual++;continue}
  if(card.image_url===entry.url&&card.image_status==='found'){skipped.done++;continue}
  const wrong=!!entry.replace&&card.image_status==='found'&&card.image_url===entry.replace
  if(!WAITING.includes(card.image_status)&&!wrong){skipped.done++;continue}
  apply.push({entry,card})
 }
 return {apply,skipped}
}

export async function photoExists(url,{fetchImpl=fetch}={}){
 const r=await fetchImpl(url,{method:'HEAD',redirect:'follow',signal:AbortSignal.timeout(20000)}).catch(()=>null)
 if(!r||r.status!==200)return false
 const type=String(r.headers.get('content-type')||''),size=Number(r.headers.get('content-length')||0)
 return type.startsWith('image/')&&!PLACEHOLDER_SIZES.has(size)&&(!size||size>8000)
}

// A few requests at a time per site, so no site gets a burst.
async function checkAll(items,exists,{perHost=3,deadline}){
 const byHost=new Map()
 for(const item of items){const host=new URL(item.entry.url).host;if(!byHost.has(host))byHost.set(host,[]);byHost.get(host).push(item)}
 const ok=[];let failed=0,stopped=false
 await Promise.all([...byHost.values()].flatMap(list=>Array.from({length:perHost},async()=>{
  while(list.length){
   if(Date.now()>deadline){stopped=true;return}
   const item=list.shift()
   if(await exists(item.entry.url))ok.push(item);else failed++
  }
 })))
 return {ok,failed,stopped}
}

export async function applyExtraPhotos({db,entries=loadExtraPhotos(),exists=photoExists,dryRun=false,log=console.log,minutes=15,size=200}){
 const cards=[]
 const ids=[...new Set(entries.map(e=>e.id))]
 for(let i=0;i<ids.length;i+=size){
  const part=ids.slice(i,i+size)
  cards.push(...await loadAll(()=>db.from('cards').select('id,sigla,numero,source_uid,image_status,image_url,image_source,manual_overrides').in('id',part),{key:'id'}))
 }
 const plan=planExtraPhotos(entries,cards)
 const summary={entries:entries.length,waiting:plan.apply.length,...plan.skipped,written:0,unreachable:0,by_source:{},dry_run:dryRun}
 if(dryRun){
  await log(`Foto da altre fonti: ${plan.apply.length} carte da completare (prova, nessuna scrittura).`)
  return summary
 }
 const {ok,failed,stopped}=await checkAll(plan.apply,exists,{deadline:Date.now()+minutes*60000})
 summary.unreachable=failed;summary.stopped=stopped
 for(const {entry,card} of ok){
  // The current state is repeated as a condition: a card changed in the
  // meantime is left alone.
  await retry(async()=>{
   const q=db.from('cards').update({image_url:entry.url,image_status:'found',image_source:entry.source,image_last_error:null}).eq('id',card.id).eq('image_status',card.image_status)
   const {error}=await(card.image_url==null?q.is('image_url',null):q.eq('image_url',card.image_url))
   if(error)throw Error(error.message)
  })
  summary.written++
  summary.by_source[entry.source]=(summary.by_source[entry.source]||0)+1
 }
 const parts=Object.entries(summary.by_source).map(([s,n])=>`${SOURCES[s]||s} ${n}`).join(', ')
 await log(`Foto da altre fonti: ${summary.written} foto esatte${parts?` (${parts})`:''}; ${summary.done} già a posto, ${summary.changed+summary.gone} carte cambiate o tolte, ${summary.manual} con foto scelta a mano, ${failed} immagini non raggiungibili${stopped?'; tempo finito, il resto alla prossima esecuzione':''}.`)
 return summary
}

if(import.meta.url===`file://${process.argv[1]}`){
 if(process.env.EXTRA_PHOTOS==='off'){console.log('Foto da altre fonti spente.');process.exit(0)}
 const url=process.env.NEXT_PUBLIC_SUPABASE_URL,secret=process.env.SUPABASE_SERVICE_ROLE_KEY
 if(!url||!secret)throw Error('Configurare URL e SERVICE_ROLE_KEY del PostgREST locale.')
 const db=createClient(url,secret,{auth:{persistSession:false,autoRefreshToken:false}})
 console.log(JSON.stringify(await applyExtraPhotos({db,dryRun:process.env.DRY_RUN==='true',minutes:Number(process.env.EXTRA_PHOTOS_MINUTES||15)})))
}
