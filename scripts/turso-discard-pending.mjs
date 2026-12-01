// Discards worker publications still waiting on Turso for one worker run
// (RUN_PREFIX = its GitHub run id). Only journals not yet fully applied, and
// only their unpublished remainder: rows already published stay as they are.
// Catalogue rows are never touched. Use only with the worker stopped.
import {connectCatalogDatabase} from './turso-worker-runtime.mjs'
export async function discardPending(client,prefix){
 if(!/^\d{6,30}$/.test(String(prefix)))throw Error('RUN_PREFIX non valido.')
 const like=String(prefix)+'%'
 const journals=(await client.execute({sql:"SELECT run_id,state,cursor,total FROM _catalog_worker_journal WHERE run_id LIKE ? AND state IN ('ready','publishing') ORDER BY run_id",args:[like]})).rows
 const tx=await client.transaction('write')
 try{
  await tx.execute({sql:"DELETE FROM _catalog_worker_chunks WHERE run_id IN (SELECT run_id FROM _catalog_worker_journal WHERE run_id LIKE ? AND state IN ('ready','publishing'))",args:[like]})
  await tx.execute({sql:"DELETE FROM _catalog_worker_journal WHERE run_id LIKE ? AND state IN ('ready','publishing')",args:[like]})
  await tx.commit()
 }catch(error){await tx.rollback().catch(()=>{});throw error}finally{tx.close()}
 return {discarded:journals.length,changes:journals.reduce((n,j)=>n+Number(j.total)-Number(j.cursor),0),journals:journals.map(j=>({run_id:j.run_id,state:j.state,cursor:Number(j.cursor),total:Number(j.total)}))}
}
if(import.meta.url===`file://${process.argv[1]}`){
 const {client}=await connectCatalogDatabase(process.env,{expiration:'1h'})
 try{console.log(JSON.stringify(await discardPending(client,process.env.RUN_PREFIX)))}finally{client.close()}
}
