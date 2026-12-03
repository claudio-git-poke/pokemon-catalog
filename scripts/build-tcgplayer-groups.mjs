// Builds data/tcgplayer-groups.json: for every set of ours with cards still
// without a photo, the TCGplayer group (via TCGCSV) whose cards agree with it.
// A group is kept only when at least 60% of the set's Pokémon (and at least 3)
// agree on number and species, and clearly more than the next best group.
import {matchGroup,CATEGORY} from './tcgplayer-photos.mjs'

const groupCode=name=>String(name||'').split(':')[0].trim().toUpperCase().replace(/\+/g,'P').replace(/[^A-Z0-9-]/g,'')
const base=name=>String(name||'').replace(/\s*\([^)]*\)\s*$/,'').trim()
// sigla: our set (e.g. S8A@JP); groups: [{groupId,name,category,products}].
export function chooseGroup(cards,groups,{sigla='',minRatio=0.6,minAgree=3,margin=1.5}={}){
 const code=String(sigla).split('@')[0].toUpperCase()
 const year=code.match(/^(\d{4})/)?.[1]
 const scored=[]
 for(const g of groups){
  if(/jumbo|oversize/i.test(g.name))continue
  const r=matchGroup(cards,g.products)
  if(r.agree)scored.push({group:g.groupId,name:g.name,category:g.category,agree:r.agree,pokemon:r.pokemon,ratio:r.ratio,matched:r.matches.length})
 }
 scored.sort((a,b)=>b.agree-a.agree||b.ratio-a.ratio)
 const [best,second]=scored
 // The group named with our set code (e.g. "S8a: 25th Anniversary Collection").
 const named=scored.find(x=>code&&groupCode(x.name)===code&&x.agree>=minAgree&&x.ratio>=0.4)
 if(named)return {chosen:named,best,second,why:'code'}
 // McDonald's of the same year (e.g. 2015XY -> "McDonald's Promos 2015").
 const mcd=year&&scored.find(x=>/mcdonald/i.test(x.name)&&x.name.includes(year)&&x.agree>=minAgree)
 if(mcd)return {chosen:mcd,best,second,why:'year'}
 // A McDonald's set of a given year maps only to that year's McDonald's group.
 if(year)return {chosen:null,best,second}
 if(!best||best.agree<minAgree||best.ratio<minRatio)return {chosen:null,best,second}
 if(second&&second.agree*margin>best.agree){
  // Same set in another printing ("Base Set" / "Base Set (Shadowless)"):
  // the same pictures, so the plain name is used.
  const twins=scored.filter(x=>base(x.name)===base(best.name)&&x.agree===best.agree)
  const pick=twins.find(x=>x.name===base(x.name))||best
  // Every other close group is clearly worse on both agreement and ratio
  // (e.g. "Base Set" 66/96% against "Base Set 2" 62/90%).
  const others=scored.filter(x=>base(x.name)!==base(best.name)&&x.agree*margin>best.agree)
  if(others.every(x=>x.agree<best.agree&&x.ratio<=best.ratio-0.03))return {chosen:pick,best,second,why:twins.length>1?'printing':'dominant'}
  return {chosen:null,best,second}
 }
 return {chosen:best,best,second,why:'agree'}
}
export const categoryFor=lingua=>lingua==='JP'?CATEGORY.JP:CATEGORY.EN

// Usage: node scripts/build-tcgplayer-groups.mjs <catalogue.db> <tcgcsv-cache-dir> <sigla...>
// catalogue.db: SQLite copy of the Turso catalogue; cache: <category>-<group>.json
// product lists and groups-<category>.json, as downloaded from tcgcsv.com.
if(import.meta.url===`file://${process.argv[1]}`){
 const [dbPath,cache,...targets]=process.argv.slice(2)
 const {DatabaseSync}=await import('node:sqlite')
 const {readFileSync,writeFileSync}=await import('node:fs')
 const db=new DatabaseSync(dbPath,{readOnly:true})
 const groups={}
 for(const cat of [3,85])groups[cat]=JSON.parse(readFileSync(`${cache}/groups-${cat}.json`,'utf8')).map(g=>({...g,category:cat,products:JSON.parse(readFileSync(`${cache}/${cat}-${g.groupId}.json`,'utf8'))}))
 const sets={}
 for(const sigla of targets){
  const cards=db.prepare("SELECT json_extract(_row,'$.id') id,json_extract(_row,'$.numero') numero,json_extract(_row,'$.nome') nome FROM _copy_cards WHERE json_extract(_row,'$.sigla')=?").all(sigla)
  const {chosen}=chooseGroup(cards,groups[categoryFor(sigla.split('@')[1])],{sigla})
  if(chosen)sets[sigla]={category:chosen.category,group:chosen.group,name:chosen.name,ratio:Math.round(chosen.ratio*100)/100,agree:chosen.agree,pokemon:chosen.pokemon}
 }
 // Old Japanese promo lists with running numbers: matched by name (matchByName).
 for(const [sigla,name] of [['SM-P@JP','SM-P: Sun & Moon Promos'],['XY-P@JP','XY-P: XY Promos']]){
  const g=groups[85].find(x=>x.name===name)
  if(g)sets[sigla]={category:85,group:g.groupId,name:g.name,mode:'name'}
 }
 // Sets whose machine-translated names cannot agree on species: the group is
 // known, the photo step checks every card by number, set size, HP and type.
 for(const [sigla,name] of [['ADV1@JP','ADV Expansion Pack']]){
  const g=groups[85].find(x=>x.name===name)
  if(g&&!sets[sigla])sets[sigla]={category:85,group:g.groupId,name:g.name}
 }
 // McDonald's of every year in one set of ours: all McDonald's groups, matched
 // by name and printed "n/total" (matchDenominator).
 const mcd=groups[3].filter(g=>/^McDonald's (Promos \d{4}|25th Anniversary Promos)$/.test(g.name)).map(g=>g.groupId).sort((a,b)=>a-b)
 if(mcd.length)sets['MCDONALDS COLLECTION@EN']={category:3,groups:mcd,name:"McDonald's Promos (tutti gli anni)",mode:'denominator'}
 writeFileSync(new URL('../data/tcgplayer-groups.json',import.meta.url),JSON.stringify({generated_at:new Date().toISOString(),source:'tcgcsv.com (TCGplayer)',sets},null,1)+'\n')
 console.log(Object.keys(sets).length+' set abbinati su '+targets.length)
}
