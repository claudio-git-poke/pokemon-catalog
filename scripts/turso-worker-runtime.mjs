import {createHmac} from 'node:crypto'
import {workerSchemaStatements} from './turso-worker-schema.mjs'
import {hydrateWorker,captureDeltaStatements} from './turso-worker-data.mjs'
import {orderWorkerChanges,stageWorkerDelta,publishWorkerDelta,initializeWorkerJournal} from './turso-worker-publish.mjs'
import {canonicalJson} from './turso-snapshot.mjs'
import {estimateWrites} from './turso-budget.mjs'
import {createPlatform,platformConfiguration,validDatabaseName} from './turso-platform.mjs'
// Worker cycle on Turso:
// 1. restore the catalog into a disposable PostgreSQL (same schema, triggers
//    and permissions as the original Supabase project);
// 2. run the unchanged importers through PostgREST on that database;
// 3. collect the changed rows and publish them to Turso in resumable,
//    budget-limited packets. Nothing else is written to Turso.

// Rows that never reach Turso: technical log (GitHub Actions keeps it), the
// realtime counter (maintained by the Turso guards) and the append-only manual
// history (written only by manual edits on Turso).
export const UNPUBLISHED_TABLES=new Set(['catalog_sync_events','catalog_live_updates','catalog_manual_history'])

export async function connectCatalogDatabase(env=process.env,{expiration='8h',fetchImpl=fetch,clientFetch,authorization='full-access'}={}){
 const platform=createPlatform(platformConfiguration(env),{fetchImpl})
 const name=validDatabaseName(env.TURSO_DATABASE_NAME||'pokemon-catalog')
 const database=(await platform.databases()).find(d=>d.Name===name)
 if(!database?.Hostname)throw Error('Database Turso '+name+' non trovato sull’account configurato.')
 const authToken=await platform.databaseToken(name,{expiration,authorization})
 const {createClient}=await import('@libsql/client/web')
 return {client:createClient({url:'libsql://'+database.Hostname,authToken,...(clientFetch?{fetch:clientFetch}:{})}),name}
}

export async function pendingWorkerJournals(client){
 await initializeWorkerJournal(client)
 return (await client.execute("SELECT run_id FROM _catalog_worker_journal WHERE state IN ('ready','publishing') ORDER BY created_at,run_id")).rows.map(r=>String(r.run_id))
}

// executeSql must keep one session: hydration disables triggers per session.
export async function prepareWorkerDatabase({client,snapshot,executeSql,authenticatorPassword,log=()=>{}}){
 if(!/^[A-Za-z0-9]{16,64}$/.test(authenticatorPassword||''))throw Error('Password del ruolo authenticator non valida.')
 for(const [index,sql]of workerSchemaStatements(snapshot).entries()){
  try{await executeSql(sql)}catch(error){throw Error('Schema del worker, istruzione '+index+': '+error.message)}
 }
 // PostgREST logs in as authenticator and switches to the role of the JWT, as on Supabase.
 await executeSql(`DO $r$ BEGIN CREATE ROLE authenticator LOGIN NOINHERIT; EXCEPTION WHEN duplicate_object THEN NULL; END $r$; ALTER ROLE authenticator PASSWORD '${authenticatorPassword}'; GRANT anon,authenticated,service_role TO authenticator;`)
 await hydrateWorker({client,snapshot,executeSql,log})
 for(const sql of captureDeltaStatements(snapshot))await executeSql(sql)
 log({phase:'worker-ready'})
}

// Fields that change without changing the catalogue: an update touching only
// these is not published (1 December: 719,038 such changes, ~8M writes).
// Tags are compared as a set; search text, vector and source payload are
// derived from the other fields of a search entry.
// catalog_printing_inventory.source_updated_at copies the entry's updated_at: an
// entry touched without real changes would otherwise rewrite ~18,500 inventory
// rows on every group B run (about 1M real writes a day).
export const NOISE_FIELDS={'*':['updated_at'],catalog_search_entries:['updated_at','search_text','search_vector','source_payload'],catalog_export_pending:['updated_at','next_attempt_at'],catalog_printing_inventory:['updated_at','source_updated_at']}
// Card fields that only schedule the next check: published, but they do not
// make the card's entries dirty for the inventory or the export.
export const CARD_BOOKKEEPING=['updated_at','traits_checked_at','traits_next_attempt_at','traits_last_error','image_attempts','image_next_attempt_at','image_last_error']
// Queues filled by triggers on any write to an entry or a card: published only
// for entries whose content really changed in this run (removals always).
export const QUEUE_TABLES=new Set(['catalog_inventory_dirty','catalog_export_pending'])
function comparable(table,row,extra=[]){
 if(!row)return row
 const copy={...row}
 for(const f of [...NOISE_FIELDS['*'],...(NOISE_FIELDS[table]||[]),...extra])delete copy[f]
 if(Array.isArray(copy.tags))copy.tags=[...copy.tags].map(String).sort()
 return copy
}
export function isNoise(table,first,last,extra=[]){
 return first!==null&&last!==null&&canonicalJson(comparable(table,first,extra))===canonicalJson(comparable(table,last,extra))
}
export async function collectWorkerChanges(querySql){
 const rows=await querySql('SELECT table_name,record_key,first_old,last_new FROM catalog_internal.turso_worker_delta ORDER BY table_name,record_key::text')
 const changes=[],skipped={},unchanged={},noise={},queued=[]
 const count=(o,t)=>{o[t]=(o[t]||0)+1}
 const realEntries=new Set(),realCards=new Set()
 for(const row of rows){
  if(UNPUBLISHED_TABLES.has(row.table_name)){count(skipped,row.table_name);continue}
  // Inserted and deleted again, or changed and restored: nothing to publish.
  if(canonicalJson(row.first_old)===canonicalJson(row.last_new)){count(unchanged,row.table_name);continue}
  if(isNoise(row.table_name,row.first_old,row.last_new)){count(noise,row.table_name);continue}
  const change={table_name:row.table_name,record_key:row.record_key,first_old:row.first_old,last_new:row.last_new}
  if(QUEUE_TABLES.has(row.table_name)){queued.push(change);continue}
  if(row.table_name==='catalog_search_entries')realEntries.add((row.last_new||row.first_old).entry_key)
  if(row.table_name==='cards'&&!isNoise('cards',row.first_old,row.last_new,CARD_BOOKKEEPING))realCards.add(Number((row.last_new||row.first_old).id))
  changes.push(change)
 }
 const ids=[...realCards].filter(Number.isSafeInteger)
 for(let i=0;i<ids.length;i+=5000){
  const part=ids.slice(i,i+5000)
  for(const r of await querySql('SELECT entry_key FROM public.catalog_search_entries WHERE card_id IN ('+part.join(',')+')'))realEntries.add(r.entry_key)
 }
 for(const change of queued){
  const key=(change.last_new||change.first_old).entry_key
  if(change.last_new===null||realEntries.has(key))changes.push(change);else count(noise,change.table_name)
 }
 return {changes,skipped,unchanged,noise}
}

export function summarizeChanges(changes){
 const tables={}
 for(const change of changes){
  const entry=tables[change.table_name]||={inserts:0,updates:0,deletes:0,estimated_writes:0}
  entry[change.first_old===null?'inserts':change.last_new===null?'deletes':'updates']++
  entry.estimated_writes+=estimateWrites(change.table_name)
 }
 return {changes:changes.length,estimated_writes:Object.values(tables).reduce((n,t)=>n+t.estimated_writes,0),tables}
}

// Parents first, child deletions before parent deletions, then split into
// packets that each fit the sealed-archive limits.
export function packWorkerChanges(schema,changes,{maxChanges=10000,maxBytes=40*1024*1024}={}){
 const parts=[];let current=[],bytes=0
 for(const change of orderWorkerChanges(schema,changes)){
  const size=Buffer.byteLength(canonicalJson(change))
  if(size>maxBytes)throw Error('Differenza troppo grande: '+change.table_name)
  if(current.length&&(current.length>=maxChanges||bytes+size>maxBytes)){parts.push(current);current=[];bytes=0}
  current.push(change);bytes+=size
 }
 if(current.length)parts.push(current)
 return parts
}

export async function stageWorkerRun(client,schema,{runId,changes}){
 if(!/^\d{1,26}$/.test(String(runId)))throw Error('Identificativo dell’esecuzione non valido.')
 const meta=(await client.execute('SELECT source_id,complete FROM _catalog_snapshot_meta WHERE id=1')).rows[0]
 if(!Number(meta?.complete))throw Error('Copia Turso non verificata.')
 const parts=packWorkerChanges(schema,changes),staged=[]
 for(const [index,part]of parts.entries()){
  const packet={contract:'catalog-worker-delta-v1',run_id:String(runId)+String(index).padStart(3,'0'),source_id:meta.source_id,manual_versions:[],changes:part}
  staged.push(await stageWorkerDelta(client,schema,packet,{allowPending:index>0}))
 }
 return staged
}

// Counts the rows read by Turso from the Hrana responses (rows_read).
export function createReadCounter(fetchImpl=fetch){
 let total=0
 const walk=value=>{
  if(Array.isArray(value)){for(const item of value)walk(item);return}
  if(!value||typeof value!=='object')return
  for(const [key,item]of Object.entries(value)){if(key==='rows_read'&&typeof item==='number')total+=item;else walk(item)}
 }
 return {
  total:()=>total,
  async fetch(input,init){
   const response=await fetchImpl(input,init),text=await response.text()
   for(const line of text.split('\n')){if(!line.trim())continue;try{walk(JSON.parse(line))}catch{}}
   return new Response(text,{status:response.status,statusText:response.statusText,headers:response.headers})
  }
 }
}

// Publishes pending packets in order until the write budget, the read budget
// or the deadline. A publication that reads more than maxReadsPerRow rows per
// published row stops with an error after its first batch: on 27 November a
// trigger scanning the manual history read 70,000 rows per published row.
export async function publishPendingWork(client,schema,{writeBudget,readBudget=Infinity,readsUsed=()=>0,maxReadsPerRow=Infinity,deadline=Infinity,clock=Date.now,log=()=>{}}){
 let remaining=writeBudget,published=0
 const result={journals:[],estimated_writes:0,complete:true}
 const startReads=readsUsed()
 for(const runId of await pendingWorkerJournals(client)){
  if(clock()>deadline||remaining<=0||readsUsed()-startReads>=readBudget){result.complete=false;break}
  let outcome,stopped=false,lastRows=Number((await client.execute({sql:'SELECT cursor FROM _catalog_worker_journal WHERE run_id=?',args:[runId]})).rows[0]?.cursor||0)
  do{
   const before=readsUsed()
   outcome=await publishWorkerDelta(client,schema,runId,{writeBudget:remaining,maxBatches:1,log,clock})
   remaining-=outcome.estimated_writes||0;result.estimated_writes+=outcome.estimated_writes||0
   const rows=Number(outcome.rows)-lastRows,reads=readsUsed()-before
   if(rows>0&&reads/rows>maxReadsPerRow)throw Error(`Pubblicazione fermata: ${Math.round(reads/rows)} righe lette per riga pubblicata (limite ${maxReadsPerRow}).`)
   lastRows=Number(outcome.rows)
   if(readsUsed()-startReads>=readBudget){result.read_budget_reached=true;stopped=true}
  }while(!stopped&&!outcome.complete&&!outcome.budget_reached&&clock()<=deadline&&(outcome.estimated_writes||0)>0)
  result.journals.push({run_id:runId,complete:outcome.complete,rows:outcome.rows,total:outcome.total})
  if(!outcome.complete){result.complete=false;break}
  published++
 }
 return {...result,published,rows_read:readsUsed()-startReads}
}

// Service-role token for the local PostgREST only (random secret per run).
export function signServiceRoleToken(secret,{now=Date.now(),hours=12}={}){
 if(!/^[a-f0-9]{64}$/.test(secret||''))throw Error('Segreto JWT locale non valido.')
 const part=value=>Buffer.from(JSON.stringify(value)).toString('base64url')
 const body=part({alg:'HS256',typ:'JWT'})+'.'+part({role:'service_role',iss:'turso-worker',iat:Math.floor(now/1000),exp:Math.floor(now/1000)+hours*3600})
 return body+'.'+createHmac('sha256',secret).update(body).digest('base64url')
}
