// Card photos from the TCGplayer catalogue, downloaded through TCGCSV
// (tcgcsv.com, free public mirror of TCGplayer's API; "permission is
// implicit", a free site displaying information is the intended use). Used for
// sets no other free source has: vintage Japanese sets and promos, McDonald's,
// trainer kits, Celebrations/30th classic collections.
//
// data/tcgplayer-groups.json maps our sets (sigla) to TCGplayer groups; it is
// built by scripts/build-tcgplayer-groups.mjs, which keeps a group only when
// most of the set's Pokémon agree on number and species. A card takes a photo:
// - number and Pokémon agree, or
// - the Pokémon appears once in the set and once in the group (unnumbered
//   vintage sets), or
// - a non-Pokémon card with the same number, only in groups that agree >= 90%.
// Photos of the same language (JP group for JP cards, English group for EN/INT
// cards) are exact; for other languages they are labelled reference photos
// (status 'placeholder', source 'reference:EN' / 'reference:JP'). An image is
// used only if TCGplayer answers with a real image.
import {createClient} from '@supabase/supabase-js'
import {readFileSync} from 'node:fs'
import {loadAll} from './run-twin-traits.mjs'
import {speciesOf} from './twin-traits.mjs'

export const CATEGORY={EN:3,JP:85}
export const SAME_LANGUAGE={3:['EN','INT'],85:['JP']}
const MANUAL=['image_url','image_status','image_source']
export const productNumber=product=>{
 const raw=(product.extendedData||[]).find(e=>e.name==='Number')?.value
 const n=Number.parseInt(String(raw||'').replace(/^[A-Za-z.\s-]*/,''),10)
 return n>0?n:null
}
export const productName=product=>String(product.name||'').replace(/\s+-\s+[A-Za-z]*\d+(?:\/[A-Za-z0-9-]+)?$/,'').replace(/\s*\((?:[^)]*)\)\s*$/,'').trim()
export const isCard=product=>(product.extendedData||[]).some(e=>['Number','HP','Rarity','CardType'].includes(e.name))
export const imageOf=product=>product.productId?`https://tcgplayer-cdn.tcgplayer.com/product/${product.productId}_in_1000x1000.jpg`:null
const normal=value=>String(value||'').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g,'').replace(/[^a-z0-9぀-ヿ一-鿿]+/g,'')
const overlap=(a,b)=>[...a].some(x=>b.has(x))
const only=(map,key)=>map.get(key)?.length===1?map.get(key)[0]:null

// Promo sets with running numbers (old SM-P/XY-P lists): the same name, unique
// in both lists or, among cards with that name, the only one within 8 numbers.
export function matchByName(cards,products){
 const items=products.filter(isCard).map(p=>({p,n:productNumber(p),name:normal(productName(p))})).filter(it=>it.name)
 const byName=new Map(),ours=new Map()
 for(const it of items){if(!byName.has(it.name))byName.set(it.name,[]);byName.get(it.name).push(it)}
 for(const c of cards){const k=normal(c.nome);if(!ours.has(k))ours.set(k,[]);ours.get(k).push(c)}
 const matches=[]
 for(const c of cards){
  const k=normal(c.nome),theirs=byName.get(k)||[]
  if(!k||!theirs.length)continue
  if(theirs.length===1&&ours.get(k).length===1){matches.push({card:c,product:theirs[0].p,how:'name'});continue}
  const near=theirs.filter(it=>it.n&&Math.abs(it.n-Number(c.numero))<=8)
  const rivals=ours.get(k).filter(o=>near.some(it=>Math.abs(it.n-Number(o.numero))<=8))
  if(near.length===1&&rivals.length===1)matches.push({card:c,product:near[0].p,how:'name-near'})
 }
 return {matches,pokemon:cards.length,agree:matches.length,ratio:cards.length?matches.length/cards.length:0}
}
// cards: our cards of one set; products: one TCGplayer group.
export function matchGroup(cards,products,{loose=false}={}){
 const items=products.filter(isCard).map(p=>({p,n:productNumber(p),species:speciesOf(productName(p)),name:normal(productName(p))}))
 const byNumber=new Map(),bySpecies=new Map(),ourSpecies=new Map()
 for(const it of items){if(it.n){if(!byNumber.has(it.n))byNumber.set(it.n,[]);byNumber.get(it.n).push(it)}if(it.species.size===1){const s=[...it.species][0];if(!bySpecies.has(s))bySpecies.set(s,[]);bySpecies.get(s).push(it)}}
 const ours=cards.map(c=>({c,species:speciesOf(c.nome),name:normal(c.nome)}))
 for(const o of ours)if(o.species.size===1){const s=[...o.species][0];if(!ourSpecies.has(s))ourSpecies.set(s,[]);ourSpecies.get(s).push(o)}
 const matches=[];let pokemon=0,agree=0
 for(const o of ours){
  const n=Number(o.c.numero)
  const sameNumber=(byNumber.get(n)||[])
  if(o.species.size){
   pokemon++
   let hit=sameNumber.filter(it=>overlap(o.species,it.species))
   if(hit.length===1){agree++;matches.push({card:o.c,product:hit[0].p,how:'number'});continue}
   if(o.species.size===1){const s=[...o.species][0];const mine=only(ourSpecies,s),theirs=only(bySpecies,s);if(mine&&theirs){agree++;matches.push({card:o.c,product:theirs.p,how:'species'});continue}}
  }else{
   const named=sameNumber.filter(it=>it.name&&it.name===o.name)
   if(named.length===1){matches.push({card:o.c,product:named[0].p,how:'name'});continue}
   if(loose&&sameNumber.length===1&&!sameNumber[0].species.size)matches.push({card:o.c,product:sameNumber[0].p,how:'number-only'})
  }
 }
 return {matches,pokemon,agree,ratio:pokemon?agree/pokemon:0}
}

export function politeJson({delay=250,timeout=30000}={}){
 let last=0
 return async url=>{
  const u=new URL(url);if(u.hostname!=='tcgcsv.com')throw Error('Indirizzo non consentito: '+url)
  const wait=last+delay-Date.now();if(wait>0)await new Promise(r=>setTimeout(r,wait));last=Date.now()
  for(let attempt=1;;attempt++){
   const r=await fetch(u,{headers:{'User-Agent':'BindexCatalog/1.0 (+https://github.com/claudio-git-poke/pokemon-catalog)'},signal:AbortSignal.timeout(timeout)}).catch(error=>({error}))
   if(r.ok)return (await r.json()).results||[]
   if(attempt>=3)throw Error(`${url}: ${r.error?String(r.error):'HTTP '+r.status}`)
   await new Promise(res=>setTimeout(res,2000*attempt))
  }
 }
}
export const imageExists=async url=>{
 const u=new URL(url);if(u.hostname!=='tcgplayer-cdn.tcgplayer.com')return false
 const r=await fetch(u,{method:'HEAD',headers:{'User-Agent':'BindexCatalog/1.0'},signal:AbortSignal.timeout(15000)}).catch(()=>null)
 return !!r&&r.status===200&&String(r.headers.get('content-type')||'').startsWith('image/')&&Number(r.headers.get('content-length')||20000)>8000
}

export async function runTcgplayerPhotos({db,mapping,fetchJson=politeJson(),exists=imageExists,minutes=20,log=console.log,clock=Date.now}){
 const deadline=clock()+minutes*60000-10000
 const sets=Object.keys(mapping)
 const cards=(await loadAll(()=>db.from('cards').select('id,sigla,lingua,numero,nome,source_uid,image_status,image_url,image_source,manual_overrides').in('sigla',sets),{key:'id'}))
 const bySet=new Map();for(const c of cards){if(!bySet.has(c.sigla))bySet.set(c.sigla,[]);bySet.get(c.sigla).push(c)}
 const stats={sets:0,exact:0,references:0,checked:0,noImage:0,stopped:false}
 for(const [sigla,entry] of Object.entries(mapping)){
  if(clock()>deadline){stats.stopped=true;break}
  const ours=bySet.get(sigla)||[]
  const waiting=ours.filter(c=>!['found','manual'].includes(c.image_status)&&!MANUAL.some(k=>Object.hasOwn(c.manual_overrides||{},k))&&(!c.image_url||String(c.image_source||'').startsWith('reference:')))
  if(!waiting.length)continue
  stats.sets++
  const products=await fetchJson(`https://tcgcsv.com/tcgplayer/${entry.category}/${entry.group}/products`)
  const {matches}=entry.mode==='name'?matchByName(ours.filter(c=>!c.source_uid),products):matchGroup(ours,products,{loose:entry.ratio>=0.9})
  const wanted=new Set(waiting.map(c=>c.id))
  for(const {card,product} of matches){
   if(!wanted.has(card.id))continue
   if(clock()>deadline){stats.stopped=true;break}
   const url=imageOf(product);stats.checked++
   if(!url||!await exists(url)){stats.noImage++;continue}
   const exact=SAME_LANGUAGE[entry.category].includes(card.lingua)
   const patch=exact?{image_url:url,image_status:'found',image_source:'tcgplayer',image_last_error:null}:{image_url:url,image_status:'placeholder',image_source:'reference:'+(entry.category===85?'JP':'EN')}
   // A reference never replaces another reference (for example one from a twin).
   if(!exact&&card.image_url)continue
   const {error}=await db.from('cards').update(patch).eq('id',card.id).in('image_status',['missing','placeholder'])
   if(error)throw Error(error.message)
   exact?stats.exact++:stats.references++
  }
 }
 await log(`Foto da TCGplayer (TCGCSV): ${stats.exact} foto esatte e ${stats.references} di riferimento in ${stats.sets} set; ${stats.checked} immagini controllate, ${stats.noImage} senza immagine${stats.stopped?'; tempo finito, il resto alla prossima esecuzione':''}.`)
 return stats
}

if(import.meta.url===`file://${process.argv[1]}`){
 if(process.env.TCGPLAYER_PHOTOS==='off'){console.log('Foto TCGplayer spente.');process.exit(0)}
 const db=createClient(process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}})
 const mapping=JSON.parse(readFileSync(new URL('../data/tcgplayer-groups.json',import.meta.url),'utf8')).sets
 console.log(JSON.stringify(await runTcgplayerPhotos({db,mapping,minutes:Number(process.env.TCGPLAYER_PHOTOS_MINUTES||20)})))
}
