import {test} from 'node:test'
import assert from 'node:assert/strict'
import {collectWorkerChanges,isNoise,CARD_BOOKKEEPING} from '../scripts/turso-worker-runtime.mjs'

test('timestamps, reordered tags and derived search text are noise',()=>{
 assert.equal(isNoise('catalog_external_cards',{id:1,a:1,updated_at:'x'},{id:1,a:1,updated_at:'y'}),true)
 assert.equal(isNoise('catalog_search_entries',{entry_key:'k',tags:['b','a'],search_text:'x',source_payload:{v:1}},{entry_key:'k',tags:['a','b'],search_text:'y',source_payload:{v:2}}),true)
 assert.equal(isNoise('catalog_search_entries',{entry_key:'k',tags:['a']},{entry_key:'k',tags:['a','c']}),false)
 assert.equal(isNoise('cards',{id:1,image_url:null},{id:1,image_url:'u'}),false)
 assert.equal(isNoise('cards',{id:1,traits_checked_at:'a'},{id:1,traits_checked_at:'b'}),false,'scheduling is published')
 assert.equal(isNoise('cards',{id:1,traits_checked_at:'a'},{id:1,traits_checked_at:'b'},CARD_BOOKKEEPING),true)
 assert.equal(isNoise('t',null,{id:1}),false)
 assert.equal(isNoise('catalog_printing_inventory',{record_key:'k',name:'A',source_updated_at:'2026-12-03T14:00:00Z'},{record_key:'k',name:'A',source_updated_at:'2026-12-03T17:00:00Z'}),true,'inventory rebuilt from an untouched entry')
 assert.equal(isNoise('catalog_printing_inventory',{record_key:'k',name:'A',source_updated_at:'a'},{record_key:'k',name:'B',source_updated_at:'b'}),false)
})

test('queues are published only for entries that really changed',async()=>{
 const delta=[
  {table_name:'cards',record_key:[1],first_old:{id:1,image_url:null},last_new:{id:1,image_url:'u'}},
  {table_name:'cards',record_key:[2],first_old:{id:2,traits_checked_at:'a'},last_new:{id:2,traits_checked_at:'b'}},
  {table_name:'catalog_external_cards',record_key:[9],first_old:{id:9,updated_at:'a'},last_new:{id:9,updated_at:'b'}},
  {table_name:'catalog_search_entries',record_key:['e3'],first_old:{entry_key:'e3',tags:['x']},last_new:{entry_key:'e3',tags:['x','y']}},
  {table_name:'catalog_search_entries',record_key:['e4'],first_old:{entry_key:'e4',tags:['b','a']},last_new:{entry_key:'e4',tags:['a','b']}},
  {table_name:'catalog_inventory_dirty',record_key:['e1'],first_old:null,last_new:{entry_key:'e1'}},
  {table_name:'catalog_inventory_dirty',record_key:['e2'],first_old:null,last_new:{entry_key:'e2'}},
  {table_name:'catalog_inventory_dirty',record_key:['e3'],first_old:null,last_new:{entry_key:'e3'}},
  {table_name:'catalog_inventory_dirty',record_key:['e4'],first_old:null,last_new:{entry_key:'e4'}},
  {table_name:'catalog_inventory_dirty',record_key:['e5'],first_old:{entry_key:'e5'},last_new:null},
  {table_name:'catalog_export_pending',record_key:['e2'],first_old:{entry_key:'e2',next_attempt_at:'a'},last_new:{entry_key:'e2',next_attempt_at:'b'}},
  {table_name:'catalog_export_pending',record_key:['e3'],first_old:null,last_new:{entry_key:'e3',next_attempt_at:'b'}}]
 const querySql=async sql=>{
  if(sql.includes('turso_worker_delta'))return delta
  assert.match(sql,/card_id IN \(1\)/)
  return [{entry_key:'e1'}]
 }
 const {changes,noise}=await collectWorkerChanges(querySql)
 const keys=changes.map(c=>c.table_name+':'+c.record_key[0]).sort()
 assert.deepEqual(keys,['cards:1','cards:2','catalog_export_pending:e3','catalog_inventory_dirty:e1','catalog_inventory_dirty:e3','catalog_inventory_dirty:e5','catalog_search_entries:e3'])
 assert.deepEqual(noise,{catalog_external_cards:1,catalog_search_entries:1,catalog_inventory_dirty:2,catalog_export_pending:1})
})
