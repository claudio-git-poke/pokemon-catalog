import {test} from 'node:test'
import assert from 'node:assert/strict'
import {planLegacyPromos} from '../scripts/legacy-promos.mjs'
test('a legacy promo joins the official card only when one nearby card is the same Pokémon',()=>{
 const cards=[
  {id:1,sigla:'SMP@JP',numero:7,nome:'クワガノン',source_uid:'atlas:ja:SMP-1'},
  {id:2,sigla:'SMP@JP',numero:9,nome:'ピカチュウ',source_uid:'atlas:ja:SMP-2'},
  {id:3,sigla:'SMP@JP',numero:12,nome:'ピカチュウ',source_uid:'atlas:ja:SMP-3'},
  {id:10,sigla:'SM-P@JP',numero:8,nome:'Vikavolt',source_uid:null},
  {id:11,sigla:'SM-P@JP',numero:10,nome:'Pikachu',source_uid:null},
  {id:12,sigla:'SM-P@JP',numero:40,nome:'Ultra Ball',source_uid:null},
  {id:13,sigla:'SM-P@JP',numero:8,nome:'Vikavolt',source_uid:null,manual_overrides:{nome:'x'}}]
 const {merges,flags}=planLegacyPromos(cards)
 assert.deepEqual(merges.map(m=>[m.dup.id,m.keep.id]),[[10,1]])
 assert.deepEqual(flags.map(c=>c.id),[11,12],'two Pikachu nearby: ambiguous; trainers: flagged')
})

test('legacy promos are read in pages beyond the 1,000-row limit',async()=>{
 const {runLegacyPromos}=await import('../scripts/legacy-promos.mjs')
 const rows=[]
 for(let i=1;i<=1500;i++)rows.push({id:i,sigla:'SMP@JP',numero:i,nome:'ピカチュウ',source_uid:'atlas:x'+i,manual_overrides:{}})
 rows.push({id:5000,sigla:'SM-P@JP',numero:1201,nome:'Snorlax GX',source_uid:null,manual_overrides:{}})
 rows.push({id:5001,sigla:'SMP@JP',numero:1200,nome:'カビゴンGX',source_uid:'atlas:s',manual_overrides:{}})
 const db={from(){const q={f:[],select(){return q},in(k,v){q.f.push(r=>v.includes(r[k]));return q},gt(k,v){q.f.push(r=>r[k]>v);return q},order(){return q},limit(n){return Promise.resolve({data:rows.filter(r=>q.f.every(f=>f(r))).sort((a,b)=>a.id-b.id).slice(0,Math.min(n,1000)),error:null})}};return q}}
 const result=await runLegacyPromos({db,dryRun:true,log:()=>{}})
 assert.equal(result.merges,1)
})
