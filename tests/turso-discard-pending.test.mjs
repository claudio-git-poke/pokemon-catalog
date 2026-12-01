import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createClient} from '@libsql/client'
import {discardPending} from '../scripts/turso-discard-pending.mjs'
test('only the unpublished packets of the given run are discarded',async()=>{
 const db=createClient({url:':memory:'})
 await db.execute('CREATE TABLE _catalog_worker_journal(run_id TEXT PRIMARY KEY,state TEXT,cursor INTEGER,total INTEGER)')
 await db.execute('CREATE TABLE _catalog_worker_chunks(run_id TEXT,part INTEGER,data BLOB,PRIMARY KEY(run_id,part))')
 for(const [id,state,cursor] of [['4671078000','applied',10],['4671078001','publishing',4],['4671078002','ready',0],['4671099000','ready',0]]){
  await db.execute({sql:'INSERT INTO _catalog_worker_journal VALUES(?,?,?,10)',args:[id,state,cursor]})
  await db.execute({sql:'INSERT INTO _catalog_worker_chunks VALUES(?,0,x\'00\')',args:[id]})
 }
 const result=await discardPending(db,'4671078')
 assert.equal(result.discarded,2);assert.equal(result.changes,16)
 assert.deepEqual((await db.execute('SELECT run_id FROM _catalog_worker_journal ORDER BY run_id')).rows.map(r=>r.run_id),['4671078000','4671099000'])
 assert.deepEqual((await db.execute('SELECT run_id FROM _catalog_worker_chunks ORDER BY run_id')).rows.map(r=>r.run_id),['4671078000','4671099000'])
 await assert.rejects(discardPending(db,'1'),/RUN_PREFIX/)
})
