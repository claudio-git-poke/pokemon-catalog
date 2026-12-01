// Read-only analysis of the worker publications still waiting on Turso: for
// every table, how many changes are inserts, deletes and updates, and which
// fields the updates really change. Reads only the journal and its chunks
// (a few rows per packet), with a read-only token; writes nothing.
import {connectCatalogDatabase} from './turso-worker-runtime.mjs'
import {openWorkerDelta} from './turso-worker-data.mjs'
import {canonicalJson} from './turso-snapshot.mjs'
const IGNORE=new Set((process.env.NOISE_FIELDS||'updated_at,last_seen_at,synced_at,checked_at,refreshed_at,observed_at,last_checked_at').split(','))
export function changedFields(oldRow,newRow){
 const keys=new Set([...Object.keys(oldRow||{}),...Object.keys(newRow||{})])
 return [...keys].filter(k=>canonicalJson(oldRow?.[k]??null)!==canonicalJson(newRow?.[k]??null)).sort()
}
export function analyzeChanges(changes){
 const tables={}
 for(const change of changes){
  const t=tables[change.table_name]||={inserts:0,deletes:0,updates:0,only_noise:0,field_sets:{},fields:{},example:{}}
  if(change.first_old===null){t.inserts++;continue}
  if(change.last_new===null){t.deletes++;continue}
  t.updates++
  const fields=changedFields(change.first_old,change.last_new),real=fields.filter(f=>!IGNORE.has(f))
  if(!real.length)t.only_noise++
  const key=fields.join(',')||'(nessuno)';t.field_sets[key]=(t.field_sets[key]||0)+1
  for(const f of fields)t.fields[f]=(t.fields[f]||0)+1
  if(!t.example[key]&&Object.keys(t.example).length<4)t.example[key]=Object.fromEntries(fields.slice(0,4).map(f=>[f,[change.first_old[f],change.last_new[f]].map(v=>JSON.stringify(v)?.slice(0,120))]))
 }
 for(const t of Object.values(tables))t.field_sets=Object.fromEntries(Object.entries(t.field_sets).sort((a,b)=>b[1]-a[1]).slice(0,12))
 return tables
}
if(import.meta.url===`file://${process.argv[1]}`){
 const {client}=await connectCatalogDatabase(process.env,{authorization:'read-only',expiration:'1h'})
 const journals=(await client.execute("SELECT run_id,state,cursor,total,data_key,digest,chunk_count,byte_length FROM _catalog_worker_journal WHERE state<>'applied' ORDER BY run_id")).rows
 console.log(JSON.stringify({journals:journals.map(j=>({run_id:j.run_id,state:j.state,cursor:Number(j.cursor),total:Number(j.total)}))}))
 const pending=[]
 for(const j of journals){
  const chunks=(await client.execute({sql:'SELECT part,data FROM _catalog_worker_chunks WHERE run_id=? ORDER BY part',args:[j.run_id]})).rows
  const packet=openWorkerDelta(Buffer.concat(chunks.map(r=>Buffer.from(r.data))),Buffer.from(j.data_key),j.digest)
  pending.push(...packet.changes.slice(Number(j.cursor)))
 }
 console.log(JSON.stringify({pending_changes:pending.length}))
 for(const [table,t] of Object.entries(analyzeChanges(pending)))console.log(JSON.stringify({table,...t}))
 client.close()
}
