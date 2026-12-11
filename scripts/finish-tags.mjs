// Worker step (every work run): the finish of a card (normal, reverse, holo)
// for ricercaDB's akinator, when the card's own sources do not give it
// (decision of 7 December 2026). Written as a separate entry
// "finish:<card id>" and only for cards without any finish tag of their own:
//  - TCGdex: the variants TCGdex lists for that very card, downloaded offline
//    into data/finitura-tcgdex.json.gz;
//  - verified duplicates: the same card from another source, in the same
//    language (data/doppioni-verificati.csv.gz), when that one has a finish.
//  - rule, Asian sets from Sun & Moon (2016) on only: Japanese, Korean and
//    Chinese prints have no reverse there; C and U are normal, R and above
//    holo. Marked as inferred (finish_inferred), never as confirmed.
// An entry no longer needed (the card got its own finish) is removed.
// DRY_RUN=true only counts.
import {readFileSync,existsSync} from 'node:fs'
import {gunzipSync} from 'node:zlib'
import {createClient} from '@supabase/supabase-js'
import {loadAll,retry} from './run-twin-traits.mjs'

const FINISHES=['normal','reverse','holo']
const isFinish=t=>/^finish:/.test(t)

export function loadTcgdexFinishes(file=new URL('../data/finitura-tcgdex.json.gz',import.meta.url)){
 if(!existsSync(file))return []
 return JSON.parse(gunzipSync(readFileSync(file)).toString('utf8')).cards
}
// Rarity of Asian cards that no source of their own gives, from TCGdex
// (ja, ko, zh-tw, zh-cn, id, th), downloaded on 8 December 2026.
export function loadTcgdexRarities(file=new URL('../data/rarita-asiatiche-tcgdex.json.gz',import.meta.url)){
 if(!existsSync(file))return []
 return JSON.parse(gunzipSync(readFileSync(file)).toString('utf8')).cards
}
// Rarity read from the code printed on the photo (OCR, 8 December 2026):
// only the codes that also passed the check on cards of known rarity.
export function loadOcrRarities(file=new URL('../data/rarita-asiatiche-ocr.json.gz',import.meta.url)){
 if(!existsSync(file))return []
 return JSON.parse(gunzipSync(readFileSync(file)).toString('utf8')).cards.map(c=>({...c,via:'ocr'}))
}
// Card type of copies from other sources (Pokumon, PkmnCards, Limitless,
// older imports) that give none: deduced on 11 December 2026 from the same
// name in the same language, a basic Energy name or a Pokémon name.
export function loadNameCardTypes(file=new URL('../data/tipo-carta-dal-nome.json.gz',import.meta.url)){
 if(!existsSync(file))return []
 return JSON.parse(gunzipSync(readFileSync(file)).toString('utf8')).cards
}
export function planCardType({cards,cardType,inferred=[]}){
 const byId=new Map(cards.map(c=>[c.id,c])),plan=new Map()
 for(const r of inferred){
  const card=byId.get(r.id)
  if(!card||(card.source_uid??null)!==(r.uid??null)||(cardType.get(r.id)||[]).length)continue
  plan.set(r.id,{tags:['card-type:'+r.card_type],via:r.via})
 }
 return plan
}
export function planRarity({cards,rarity,rarities=[]}){
 const byId=new Map(cards.map(c=>[c.id,c])),plan=new Map()
 for(const r of rarities){
  const card=byId.get(r.id)
  if(!card||card.source_uid!==r.uid||(rarity.get(r.id)||[]).length)continue
  if(!plan.has(r.id))plan.set(r.id,{tags:['rarity:'+r.rarity],via:r.via||'tcgdex'})
 }
 return plan
}
export function loadDuplicatePairs(file=new URL('../data/doppioni-verificati.csv.gz',import.meta.url)){
 const [head,...lines]=gunzipSync(readFileSync(file)).toString('utf8').trim().split('\n')
 const cols=head.split(','),d=cols.indexOf('dup'),k=cols.indexOf('keep'),du=cols.indexOf('dup_uid'),ku=cols.indexOf('keep_uid')
 return lines.map(l=>{const x=l.split(',');return {dup:Number(x[d]),keep:Number(x[k]),dup_uid:x[du]||null,keep_uid:x[ku]||null}})
}

const ASIA=new Set(['JP','KOR','CHN-T','CHN','TH','ID'])
const MODERN_ASIA=/^(SM\d|SM-P|SMP|S\d|S-P|SV\d|SV-P|SVP|M\d|M-P|AS\d|AC\d|CS\d|CSV)/i
const NORMAL=/^rarity:(c|u|common|uncommon|rare-[cu](-.*)?)$/
const HOLO=/^rarity:(r|rr|rrr|sr|hr|ur|ar|sar|chr|csr|s|ssr|rare|holo-rare|double-rare|ultra-rare|illustration-rare|special-illustration-rare|hyper-rare|shiny-rare|shiny-ultra-rare|rare-(r|rr|sr|ar|sar|ur|hr|chr|csr)(-.*)?)$/
export function asiaRuleFinish(card,rarities){
 if(!ASIA.has(card.lingua)||!MODERN_ASIA.test(String(card.sigla||'').split('@')[0]))return null
 const holo=rarities.some(t=>HOLO.test(t)),normal=rarities.some(t=>NORMAL.test(t))
 if(holo===normal)return null
 return holo?['finish:holo']:['finish:normal']
}
// cards: [{id,source_uid,sigla,lingua}]; own: Map card id -> own finish tags (our entries excluded)
export function planFinish({cards,own,rarity=new Map(),tcgdex=[],pairs=[]}){
 const byId=new Map(cards.map(c=>[c.id,c])),plan=new Map(),stats={tcgdex:0,duplicates:0,rule:0}
 const lacks=id=>byId.has(id)&&!(own.get(id)||[]).length
 for(const t of tcgdex){
  const card=byId.get(t.id)
  if(!card||card.source_uid!==t.uid||!lacks(t.id))continue
  const tags=FINISHES.filter(f=>t.finishes.includes(f)).map(f=>'finish:'+f)
  if(tags.length){plan.set(t.id,{tags,provider:'tcgdex',from:t.uid});stats.tcgdex++}
 }
 for(const p of pairs){
  if(plan.has(p.dup)||!lacks(p.dup))continue
  const dup=byId.get(p.dup),keep=byId.get(p.keep)
  if(!keep||(p.dup_uid&&dup.source_uid!==p.dup_uid)||(p.keep_uid&&keep.source_uid!==p.keep_uid))continue
  const tags=[...new Set((own.get(p.keep)||[]).filter(t=>FINISHES.includes(t.slice(7))))].sort()
  if(tags.length){plan.set(p.dup,{tags,provider:'duplicate',from:String(p.keep)});stats.duplicates++}
 }
 for(const card of cards){
  if(plan.has(card.id)||!lacks(card.id))continue
  const tags=asiaRuleFinish(card,rarity.get(card.id)||[])
  if(tags){plan.set(card.id,{tags,provider:'rule',from:'rarity'});stats.rule++}
 }
 return {plan,stats}
}

export function finishEntry(card,{tags,provider,from}){
 return {entry_key:`finish:${card.id}`,card_id:card.id,name:card.nome||'',set_code:card.sigla,language:card.lingua,tags,facts:provider==='rule'?{finish_inferred:true}:{},
  source_url:null,verification:'catalog',image_url:null,label:{tcgdex:'Finiture della carta secondo TCGdex',duplicate:'Finiture della stessa carta da un’altra fonte',rule:'Finitura dedotta da rarità ed epoca'}[provider],
  source_payload:{provider:'finish-'+provider,metadata_scope:'finish-only',from},search_text:`${card.nome||''} ${card.sigla} ${tags.join(' ')}`.toLowerCase()}
}

export async function runFinishTags({db,tcgdex=loadTcgdexFinishes(),pairs=loadDuplicatePairs(),rarities=[...loadTcgdexRarities(),...loadOcrRarities()],inferredTypes=loadNameCardTypes(),dryRun=false,log=console.log}){
 const cards=await loadAll(()=>db.from('cards').select('id,source_uid,nome,sigla,lingua'),{key:'id'})
 const entries=await loadAll(()=>db.from('catalog_search_entries').select('entry_key,card_id,tags'),{key:'entry_key'})
 const own=new Map(),rarity=new Map(),existing=new Map(),existingRarity=new Map(),existingType=new Map(),cardType=new Map()
 for(const e of entries){
  if(e.entry_key.startsWith('finish:')){existing.set(e.card_id,e);continue}
  if(e.entry_key.startsWith('rarity-src:')){existingRarity.set(e.card_id,e);continue}
  if(e.entry_key.startsWith('cardtype-src:')){existingType.set(e.card_id,e);continue}
  if((e.tags||[]).some(t=>t.startsWith('card-type:')))cardType.set(e.card_id,['x'])
  const f=(e.tags||[]).filter(isFinish),r=(e.tags||[]).filter(t=>t.startsWith('rarity:'))
  if(f.length)own.set(e.card_id,[...(own.get(e.card_id)||[]),...f])
  if(r.length)rarity.set(e.card_id,[...(rarity.get(e.card_id)||[]),...r])
 }
 // Rarities first: the Asian finish rule uses them too.
 const rarityPlan=planRarity({cards,rarity,rarities})
 for(const [id,p] of rarityPlan)rarity.set(id,p.tags)
 const {plan,stats}=planFinish({cards,own,rarity,tcgdex,pairs})
 const byId=new Map(cards.map(c=>[c.id,c]))
 const write=[...plan].filter(([id,p])=>(existing.get(id)?.tags||[]).join('|')!==p.tags.join('|')).map(([id,p])=>finishEntry(byId.get(id),p))
 for(const [id,{tags,via}] of rarityPlan)if((existingRarity.get(id)?.tags||[]).join('|')!==tags.join('|'))write.push({...finishEntry(byId.get(id),{tags,provider:'tcgdex',from:'rarity'}),entry_key:`rarity-src:${id}`,label:via==='ocr'?'Rarità letta dalla foto':'Rarità della carta secondo TCGdex',source_payload:{provider:'rarity-'+via,metadata_scope:'rarity-only'}})
 const typePlan=planCardType({cards,cardType,inferred:inferredTypes})
 for(const [id,{tags,via}] of typePlan)if((existingType.get(id)?.tags||[]).join('|')!==tags.join('|'))write.push({...finishEntry(byId.get(id),{tags,provider:'rule',from:via}),entry_key:`cardtype-src:${id}`,label:'Tipo di carta dedotto dal nome',facts:{card_type_inferred:true},source_payload:{provider:'cardtype-'+via,metadata_scope:'card-type-only'}})
 const stale=[...existing.keys()].filter(id=>!plan.has(id)).map(id=>`finish:${id}`).concat([...existingRarity.keys()].filter(id=>!rarityPlan.has(id)).map(id=>`rarity-src:${id}`)).concat([...existingType.keys()].filter(id=>!typePlan.has(id)).map(id=>`cardtype-src:${id}`))
 const summary={...stats,rarity:rarityPlan.size,card_type:typePlan.size,to_write:write.length,stale:stale.length,dry_run:dryRun}
 if(!dryRun){
  for(let i=0;i<write.length;i+=500){const part=write.slice(i,i+500);await retry(async()=>{const {error}=await db.from('catalog_search_entries').upsert(part,{onConflict:'entry_key'});if(error)throw Error(error.message)})}
  for(let i=0;i<stale.length;i+=200){const part=stale.slice(i,i+200);await retry(async()=>{const {error}=await db.from('catalog_search_entries').delete().in('entry_key',part);if(error)throw Error(error.message)})}
 }
 await log(`Tipo di carta dal nome: ${typePlan.size} carte. Rarità asiatiche da TCGdex: ${rarityPlan.size} carte. Finitura: ${stats.tcgdex} carte da TCGdex, ${stats.duplicates} dalla stessa carta di un'altra fonte, ${stats.rule} dedotte da rarità ed epoca (set asiatici da Sole e Luna) (${write.length} righe da scrivere, ${stale.length} da togliere)${dryRun?' — prova, nessuna scrittura':''}.`)
 return summary
}

if(import.meta.url===`file://${process.argv[1]}`){
 const url=process.env.NEXT_PUBLIC_SUPABASE_URL,secret=process.env.SUPABASE_SERVICE_ROLE_KEY
 if(!url||!secret)throw Error('Configurare URL e SERVICE_ROLE_KEY del PostgREST locale.')
 const db=createClient(url,secret,{auth:{persistSession:false,autoRefreshToken:false}})
 console.log(JSON.stringify(await runFinishTags({db,dryRun:process.env.DRY_RUN==='true'})))
}
