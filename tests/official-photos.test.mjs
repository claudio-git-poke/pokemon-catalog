import {test} from 'node:test'
import assert from 'node:assert/strict'
import {codeForms,numberForm,officialUrl,findOfficialPhotos,runOfficialPhotos} from '../scripts/official-photos.mjs'

test('set codes are tried in the forms the official site uses',()=>{
 assert.deepEqual(codeForms('SV3.5@DE'),['SV3.5','SV3PT5','SV35'].filter(c=>/^[A-Z0-9]+$/.test(c)))
 assert.ok(codeForms('SWSH12.5GG@IT').includes('SWSH12PT5GG'))
 assert.ok(codeForms('SV01@FR').includes('SV01'))
 assert.ok(codeForms('SV01@FR').includes('SV1'))
 assert.deepEqual(codeForms('DP1@DE'),['DP1'])
})

test('numbers keep letter prefixes and drop leading zeros',()=>{
 assert.equal(numberForm({source_local_id:'SV001',numero:1}),'SV001')
 assert.equal(numberForm({source_local_id:'GG35',numero:35}),'GG35')
 assert.equal(numberForm({source_local_id:'007',numero:7}),'7')
 assert.equal(numberForm({source_local_id:null,numero:12}),'12')
 assert.equal(numberForm({source_local_id:'12a',numero:12}),null)
 assert.equal(numberForm({source_local_id:null,numero:0}),null)
})

test('addresses follow the language folders, Portuguese included',()=>{
 assert.equal(officialUrl('DE','DP1','1'),'https://assets.pokemon.com/assets/cms2-de-de/img/cards/web/DP1/DP1_DE_1.png')
 assert.equal(officialUrl('PT','SV01','1'),'https://assets.pokemon.com/assets/cms2-pt-br/img/cards/web/SV01/SV01_PT-BR_1.png')
 assert.equal(officialUrl('INT','BW1','5'),'https://assets.pokemon.com/assets/cms2/img/cards/web/BW1/BW1_EN_5.png')
})

const card=(id,sigla,lingua,numero,local=null)=>({id,sigla,lingua,numero,source_local_id:local})

test('the form that answers is kept for the set and missing sets are skipped',async()=>{
 const online=new Set([officialUrl('DE','SV3PT5','1'),officialUrl('DE','SV3PT5','2'),officialUrl('DE','SV3PT5','40')])
 const asked=[]
 const exists=async url=>{asked.push(url);return online.has(url)}
 const cards=[card(1,'SV3.5@DE','DE',1),card(2,'SV3.5@DE','DE',2),card(3,'SV3.5@DE','DE',3),card(4,'SV3.5@DE','DE',40),card(9,'EX1@DE','DE',1),card(10,'EX1@DE','DE',2),card(11,'X@JP','JP',1)]
 const {found,stats}=await findOfficialPhotos(cards,{exists,probeCount:2})
 assert.deepEqual(found.map(f=>f.card.id).sort((a,b)=>a-b),[1,2,4])
 assert.equal(stats.setsFound,1)
 assert.equal(stats.sets,2)
 // After the code is known, each remaining card costs one request.
 assert.equal(asked.filter(u=>u.includes('/SV3')).length,4)
 assert.equal(asked.filter(u=>u.includes('/EX1/')).length,2)
})

test('the time limit stops the search',async()=>{
 let now=0
 const exists=async()=>{now+=1000;return true}
 const cards=[card(1,'A@DE','DE',1),card(2,'B@DE','DE',1),card(3,'C@DE','DE',1)]
 const {found,stats}=await findOfficialPhotos(cards,{exists,deadline:1500,clock:()=>now})
 assert.equal(stats.stopped,true)
 assert.ok(found.length<3)
})

function fakeDb(rows){
 const updates=[]
 const db={updates,from(){
  const q={filters:[],select(){return q},in(k,v){q.filters.push(r=>v.includes(r[k]));return q},gt(k,v){q.filters.push(r=>r[k]>v);return q},order(){return q},limit(n){return Promise.resolve({data:rows.filter(r=>q.filters.every(f=>f(r))).slice(0,n),error:null})},
   update(patch){const u={patch,filters:[],eq(k,v){u.filters.push(r=>r[k]===v);return u},in(k,v){u.filters.push(r=>v.includes(r[k]));return u},select(){const hit=rows.filter(r=>u.filters.every(f=>f(r)));for(const r of hit)Object.assign(r,patch);updates.push(...hit.map(r=>r.id));return Promise.resolve({data:hit.map(r=>({id:r.id})),error:null})}};return u}}
  return q}}
 return db
}

test('photos are saved only for cards still without one and without a manual choice',async()=>{
 const rows=[
  {id:1,sigla:'DP1@DE',lingua:'DE',numero:1,source_local_id:'1',image_status:'missing',manual_overrides:{}},
  {id:2,sigla:'DP1@DE',lingua:'DE',numero:2,source_local_id:'2',image_status:'placeholder',manual_overrides:{image_url:'x'}},
  {id:3,sigla:'DP1@DE',lingua:'DE',numero:3,source_local_id:'3',image_status:'found',manual_overrides:{}},
  {id:4,sigla:'DP1@JP',lingua:'JP',numero:4,source_local_id:'4',image_status:'missing',manual_overrides:{}}]
 const db=fakeDb(rows)
 const logs=[]
 const result=await runOfficialPhotos({db,exists:async()=>true,log:l=>logs.push(l)})
 assert.deepEqual(db.updates,[1])
 assert.equal(rows[0].image_source,'pokemon-com')
 assert.equal(rows[0].image_url,officialUrl('DE','DP1','1'))
 assert.equal(rows[1].image_status,'placeholder')
 assert.equal(result.saved,1)
 assert.match(logs[0],/1 foto aggiunte/)
})
