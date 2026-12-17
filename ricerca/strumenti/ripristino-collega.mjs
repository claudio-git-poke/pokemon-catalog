// Giro a mano "collega asiatiche" (17/12/2026): ricarica il catalogo da Turso nel PostgreSQL del job
// come il worker. Con ACCESSO=scrittura si ferma se il worker ha una pubblicazione a metà
// (non la mescola con questa) e scarta le preparazioni abbandonate, come turso-worker-prepare.
// Non tocca lo stato del worker (ultimo giro, gruppo A/B).
import {readFile} from 'node:fs/promises'
import pg from 'pg'
import {connectCatalogDatabase,pendingWorkerJournals,prepareWorkerDatabase} from '../../scripts/turso-worker-runtime.mjs'
import {discardUnpublishedStages} from '../../scripts/turso-worker-publish.mjs'
import {safeTursoError} from '../../scripts/turso-client.mjs'
const log=value=>console.log(JSON.stringify(value))
const scrittura=process.env.ACCESSO==='scrittura'
let client,db,exit=0
try{
 ({client}=await connectCatalogDatabase(process.env,scrittura?{}:{authorization:'read-only'}))
 if(scrittura){
  const pending=await pendingWorkerJournals(client)
  if(pending.length)throw Error('Il worker ha una pubblicazione a metà ('+pending.join(', ')+'): riprova dopo il suo prossimo turno.')
  await discardUnpublishedStages(client)
 }
 const snapshot=JSON.parse(await readFile(new URL('../../data/turso-worker-pg-schema.json',import.meta.url),'utf8'))
 db=new pg.Client({connectionString:process.env.WORKER_PG_URL});await db.connect()
 const started=Date.now()
 await prepareWorkerDatabase({client,snapshot,executeSql:sql=>db.query(sql),authenticatorPassword:process.env.WORKER_AUTHENTICATOR_PASSWORD,log})
 log({phase:'restored',minutes:Math.round((Date.now()-started)/60000)})
}catch(error){console.error(safeTursoError(error));exit=1}
finally{client?.close();await db?.end().catch(()=>{});process.exitCode=exit}
