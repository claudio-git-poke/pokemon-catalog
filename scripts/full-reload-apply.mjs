import {readFile} from 'node:fs/promises'
import {connectCatalogDatabase,pendingWorkerJournals,publishPendingWork} from './turso-worker-runtime.mjs'
import {initializeWorkerJournal} from './turso-worker-publish.mjs'
import {sqliteFileClient} from './sqlite-file-client.mjs'
import {safeTursoError} from './turso-client.mjs'
// Full reload, step 3: copies the journals not yet published from Turso into
// the built file and applies them there in full, with no write budget (the
// file is uploaded whole afterwards). The file takes Turso's source id, since
// its content is Turso's. Only reads Turso.
const log=value=>console.log(JSON.stringify(value))
const file=process.env.CATALOG_FILE||'/tmp/pokemon-catalog.db'
let remote,local,exit=0
try{
 const schema=JSON.parse(await readFile(new URL('../data/turso-source-schema.json',import.meta.url),'utf8'))
 ;({client:remote}=await connectCatalogDatabase(process.env,{authorization:'read-only'}))
 local=sqliteFileClient(file,{fast:true})
 const sourceId=(await remote.execute('SELECT source_id FROM _catalog_snapshot_meta WHERE id=1')).rows[0]?.source_id
 if(!sourceId)throw Error('Origine del database Turso non trovata.')
 await local.execute({sql:'UPDATE _catalog_snapshot_meta SET source_id=? WHERE id=1',args:[sourceId]})
 await initializeWorkerJournal(local)
 const pending=(await remote.execute("SELECT * FROM _catalog_worker_journal WHERE state IN ('ready','publishing') ORDER BY created_at,run_id")).rows
 for(const j of pending){
  await local.execute({sql:'INSERT OR REPLACE INTO _catalog_worker_journal(run_id,source_id,digest,data_key,state,cursor,total,chunk_count,byte_length,created_at,finished_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
   args:[j.run_id,j.source_id,j.digest,j.data_key,j.state,j.cursor,j.total,j.chunk_count,j.byte_length,j.created_at,j.finished_at]})
  const chunks=(await remote.execute({sql:'SELECT part,data FROM _catalog_worker_chunks WHERE run_id=? ORDER BY part',args:[j.run_id]})).rows
  for(const c of chunks)await local.execute({sql:'INSERT OR REPLACE INTO _catalog_worker_chunks(run_id,part,data) VALUES(?,?,?)',args:[j.run_id,c.part,c.data]})
 }
 log({phase:'copied',journals:pending.length,changes:pending.reduce((n,j)=>n+Number(j.total)-Number(j.cursor),0)})
 const result=await publishPendingWork(local,schema,{writeBudget:Number.MAX_SAFE_INTEGER,log:v=>{if(v.rows%20000===0)log(v)}})
 const left=await pendingWorkerJournals(local)
 log({phase:'applied',published:result.published,estimated_writes_saved:result.estimated_writes,left:left.length})
 if(left.length||!result.complete)throw Error('Archivi non applicati per intero.')
 local.exec('PRAGMA optimize;');local.checkpoint()
}catch(error){console.error(safeTursoError(error));exit=1}
finally{remote?.close();try{local?.close()}catch{};process.exitCode=exit}
