import {atlasCards,atlasSets,normalizedSet,normalizedNumber} from './atlas-source.mjs'
import {normalizeSearch} from '../src/lib/catalog-identification.ts'
import {baseFacts} from './enrich-catalog.mjs'
import {termsForEntries} from './variant-mappings.mjs'
import {rarityTags} from './card-metadata.mjs'
import {canonicalTag} from '../src/lib/metadata-vocabulary.mjs'
import {slug} from './limitless-traits.mjs'

// Stage as printed on Japanese, Korean and Traditional Chinese cards. "V進化"
// is both VMAX and VSTAR: the name decides; "其他" (other) says nothing.
const STAGES=[[/^(たね|기본|基礎|기본 포켓몬\/찬란한)$/u,'basic'],[/^(1 ?進化|1진화|1階進化)$/u,'stage-1'],[/^(2 ?進化|2진화|2階進化)$/u,'stage-2'],
 [/^(M進化|M진화)$/u,'mega'],[/^(BREAK進化|BREAK진화)$/u,'break'],[/^(レベルアップ|레벨업)$/u,'level-up'],[/^(復元|복원)$/u,'restored'],[/^V-UNION$/u,'v-union']]
export function atlasStage(stage,name){
 const s=String(stage||'').trim()
 if(/^V進化$|^V진화$/u.test(s))return /VSTAR$/u.test(name)?'vstar':/VMAX$/u.test(name)?'vmax':null
 return STAGES.find(([re])=>re.test(s))?.[1]||null
}
// Cards checked before this date were read when the archive gave only type,
// rarity and regulation: they are read again once for HP, stage and illustrator.
export const ATLAS_METADATA_SINCE='2026-12-07T00:00:00Z'

const check=async q=>{const {data,error}=await q;if(error)throw Error(error.message);return data}
export function atlasMetadataEntry(card,detail,set){
 if(card.source_uid!==`atlas:${set.source_language}:${detail.id}`||card.source_card_id!==detail.id||card.lingua!==detail.localLanguage||normalizedSet(card.sigla)!==normalizedSet(set.set_id)||normalizedNumber(card.source_local_id)!==normalizedNumber(detail.localId))throw Error('Identità Card Atlas discordante: metadati non assegnati.')
 const hosts={ja:'www.pokemon-card.com',ko:'pokemoncard.co.kr','zh-tw':'asia.pokemon-card.com'}
 const source=new URL(detail.sourcePage)
 if(source.protocol!=='https:'||source.hostname!==hosts[set.source_language])throw Error('Pagina ufficiale della fonte non valida.')
 const m=detail.metadata||{},tags=[],facts={...baseFacts(card),asian_script:true}
 const code=x=>normalizeSearch(String(x)).replaceAll(' ','-')
 tags.push(...rarityTags(m.rarity,set.source_language))
 for(const type of Array.isArray(m.types)?m.types:[])if(code(type))tags.push('type:'+code(type))
 // The official card type, without the card name some pages glue after it.
 if(m.card_type&&code(m.card_type))tags.push(canonicalTag('card-type:'+code(m.card_type)))
 if(m.regulation&&/^[A-Z]$/.test(m.regulation))tags.push('regulation:'+m.regulation.toLowerCase())
 const pokemon=canonicalTag('card-type:'+code(m.card_type||''))==='card-type:pokemon'
 if(pokemon&&Number.isInteger(Number(m.hp))&&Number(m.hp)>0)tags.push('hp:'+Number(m.hp))
 const stage=pokemon?atlasStage(m.stage,detail.name):null
 if(stage)tags.push('stage:'+stage)
 for(const author of Array.isArray(m.author)?m.author:[])if(typeof author==='string'&&author.length<=120&&slug(author))tags.push('illustrator:'+slug(author))
 // Literal suffixes establish a card mechanic, never its foil, texture or stamp.
 const suffix=detail.name.match(/(?:LV[.]?X|VSTAR|VMAX|GX|EX|ex|V)$/u)?.[0]
 if(suffix){tags.push('category:'+suffix.toLowerCase().replace(/^lv[.]?x$/,'lv-x'));const key={ex:'name_has_ex',gx:'name_has_gx',vmax:'name_has_vmax',vstar:'name_has_vstar','lv.x':'name_has_lv',lvx:'name_has_lv'}[suffix.toLowerCase()];if(key)facts[key]=true}
 const number=detail.localId.startsWith('UNNUMBERED:')?null:normalizedNumber(detail.localId).toLowerCase()
 return {entry_key:`atlas-metadata:${card.id}`,card_id:card.id,name:card.nome,set_code:card.sigla,language:card.lingua,
  collector_number:number,denominator:m.set_total?String(m.set_total).replace(/^0+(?=\d)/,''):null,
  tags:[...new Set(tags)].sort(),facts,source_url:source.href,
  source_payload:{provider:'card-atlas',id:detail.id,localId:number,source_language:set.source_language,rarity:m.rarity??null,metadata_scope:'card-metadata-only',reference_image_only:true,metadata:m},
  verification:'source',image_url:null,label:'Dati della carta da catalogo ufficiale · finitura e stampini da verificare',
  search_text:normalizeSearch(`${card.nome} ${detail.name} ${card.sigla} ${card.codice||''}`),updated_at:new Date().toISOString()}
}

export async function enrichAtlasMetadata({db,root,log=console.log,limit=200,budgetMs=60000,loadSets=atlasSets,loadCards=atlasCards}){
 const deadline=Date.now()+budgetMs,stats={attempted:0,checked:0,indexed:0,errors:0}
 // First the cards read before the archive gave HP, stage and illustrator,
 // then the new ones.
 let cards=await check(db.from('cards').select('*').like('source_uid','atlas:%').lt('traits_checked_at',ATLAS_METADATA_SINCE).order('id').limit(limit))
 const recheck=cards.length>0
 if(!recheck)cards=await check(db.from('cards').select('*').like('source_uid','atlas:%').is('traits_checked_at',null).lte('traits_next_attempt_at',new Date().toISOString()).order('id').limit(limit))
 if(!cards.length)return stats
 const sets=await loadSets(root),cache=new Map(),entries=[],checkedIds=[]
 for(const card of cards){
  if(Date.now()>deadline-5000)break
  stats.attempted++
  try{
   const candidates=sets.filter(s=>s.source_language===card.source_language&&normalizedSet(s.set_id)===normalizedSet(card.sigla))
   if(candidates.length!==1)throw Error('Set regionale mancante o ambiguo nell’archivio.')
   const set=candidates[0],key=`${set.source_language}:${set.set_id}`
   if(!cache.has(key))cache.set(key,await loadCards(root,set))
   const matches=cache.get(key).filter(d=>d.id===card.source_card_id)
   if(matches.length!==1)throw Error('Identificativo originale assente o duplicato nell’archivio.')
   entries.push(atlasMetadataEntry(card,matches[0],set));checkedIds.push(card.id)
  }catch(error){
   stats.errors++
   // A card read again keeps its earlier tags: it is not retried every run.
   const patch=recheck?{traits_checked_at:new Date().toISOString(),traits_last_error:String(error)}:{traits_next_attempt_at:new Date(Date.now()+86400000).toISOString(),traits_last_error:String(error)}
   await check(db.from('cards').update(patch).eq('id',card.id));await log(`Metadati Atlas #${card.id}: ${String(error)}`)
  }
 }
 if(entries.length){
  const terms=termsForEntries(entries).map(t=>t.kind==='card-type'?{...t,aliases:[]}:t.kind==='regulation'?{...t,aliases:[`regolamento ${t.code.split(':')[1]}`,`regulation ${t.code.split(':')[1]}`]}:t)
  if(terms.length)await check(db.from('catalog_terms').upsert(terms,{onConflict:'code',ignoreDuplicates:true}))
  // Only entries whose tags change are written again (each write costs on Turso).
  const before=new Map()
  for(let i=0;i<entries.length;i+=200)for(const row of await check(db.from('catalog_search_entries').select('entry_key,tags').in('entry_key',entries.slice(i,i+200).map(e=>e.entry_key))))before.set(row.entry_key,[...(row.tags||[])].sort().join('|'))
  const changed=entries.filter(e=>before.get(e.entry_key)!==e.tags.join('|'))
  if(changed.length)await check(db.from('catalog_search_entries').upsert(changed,{onConflict:'entry_key'}))
  stats.changed=(stats.changed||0)+changed.length
  await check(db.from('cards').update({traits_checked_at:new Date().toISOString(),traits_next_attempt_at:new Date(Date.now()+180*86400000).toISOString(),traits_last_error:null}).in('id',checkedIds))
  stats.checked=entries.length;stats.indexed=entries.length
  await log(`Metadati Atlas: ${entries.length} carte lette${recheck?' di nuovo (PS, stadio, illustratore)':''}, ${changed.length} con tag cambiati; finitura e stampini sconosciuti.`)
 }
 return stats
}
