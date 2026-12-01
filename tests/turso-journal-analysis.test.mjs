import {test} from 'node:test'
import assert from 'node:assert/strict'
import {changedFields,analyzeChanges} from '../scripts/turso-journal-analysis.mjs'
test('updates that only touch timestamps are counted as noise',()=>{
 assert.deepEqual(changedFields({a:1,updated_at:'x'},{a:1,updated_at:'y'}),['updated_at'])
 const t=analyzeChanges([
  {table_name:'t',first_old:{id:1,a:1,updated_at:'x'},last_new:{id:1,a:1,updated_at:'y'}},
  {table_name:'t',first_old:{id:2,a:1},last_new:{id:2,a:2}},
  {table_name:'t',first_old:null,last_new:{id:3}},
  {table_name:'t',first_old:{id:4},last_new:null}]).t
 assert.equal(t.updates,2);assert.equal(t.only_noise,1);assert.equal(t.inserts,1);assert.equal(t.deletes,1)
 assert.deepEqual(t.field_sets,{updated_at:1,a:1})
})
