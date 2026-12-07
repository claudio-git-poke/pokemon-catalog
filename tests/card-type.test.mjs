import test from 'node:test'
import assert from 'node:assert/strict'
import {cardTypeTags,searchableMetadataTags} from '../scripts/card-metadata-tags.mjs'
import {planCardTypes,backfillCardTypes} from '../scripts/backfill-card-type.mjs'

test('card type from TCGdex trainer kind, energy kind or category, in every language',()=>{
 assert.deepEqual(cardTypeTags({trainerType:'Unterstützerkarte'},'de'),['card-type:supporter'])
 assert.deepEqual(cardTypeTags({trainerType:'Outil'},'fr'),['card-type:tool'])
 assert.deepEqual(cardTypeTags({trainerType:'Stadium'},'id'),['card-type:stadium'])
 assert.deepEqual(cardTypeTags({energyType:'Spezial'},'de'),['card-type:special-energy'])
 assert.deepEqual(cardTypeTags({energyType:'Básico'},'es'),['card-type:basic-energy'])
 assert.deepEqual(cardTypeTags({category:'Pokemon'},'en'),['card-type:pokemon'])
 assert.deepEqual(cardTypeTags({trainerType:'Ace Spec',category:'Trainer'},'en'),['card-type:trainer'],'ACE SPEC: only "trainer"')
 assert.deepEqual(cardTypeTags({},'en'),[])
 assert.ok(searchableMetadataTags({trainerType:'Supporter',illustrator:'Gossan'},'en').includes('card-type:supporter'))
})

test('only entries without a card type get one, from their saved source data',()=>{
 const rows=[
  {entry_key:'card:1',tags:['regulation:g'],source_payload:{trainerType:'Tool',source_language:'id'}},
  {entry_key:'card:2',tags:['card-type:item'],source_payload:{trainerType:'Item'}},
  {entry_key:'card:3',tags:[],source_payload:{energyType:'Normal',source_language:'pt'}},
  {entry_key:'card:4',tags:[],source_payload:{trainerType:'Goldenrod Game Corner'}}]
 assert.deepEqual(planCardTypes(rows),[{entry_key:'card:1',tags:['card-type:tool','regulation:g']},{entry_key:'card:3',tags:['card-type:basic-energy']}])
})

test('the step pages through saved entries and writes once',async()=>{
 const rows=[{entry_key:'card:1',tags:['regulation:g'],source_payload:{trainerType:'Supporter'}},{entry_key:'card:2',tags:[],source_payload:{energyType:'Special'}}]
 const db={from(){const f=[];let patch=null,lim=1e9;const q={select(){return q},not(k){const key=k.split('->>')[1];f.push(r=>r.source_payload[key]!=null);return q},gt(k,v){f.push(r=>r[k]>v);return q},order(){return q},
  limit(n){lim=n;return Promise.resolve({data:rows.filter(r=>f.every(x=>x(r))).slice(0,lim),error:null})},update(p){patch=p;return q},
  eq(k,v){for(const r of rows)if(r[k]===v)Object.assign(r,patch);return Promise.resolve({error:null})}};return q}}
 const first=await backfillCardTypes({db,log:()=>{}})
 assert.equal(first.written,2);assert.deepEqual(rows[0].tags,['card-type:supporter','regulation:g']);assert.deepEqual(rows[1].tags,['card-type:special-energy'])
 assert.equal((await backfillCardTypes({db,log:()=>{}})).written,0)
})
