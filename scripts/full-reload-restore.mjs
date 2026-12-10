import {readFile} from 'node:fs/promises'
import pg from 'pg'
import {connectCatalogDatabase,prepareWorkerDatabase,pendingWorkerJournals} from './turso-worker-runtime.mjs'
import {safeTursoError} from './turso-client.mjs'
// Full reload, step 1: restores the catalog from Turso into the disposable
// PostgreSQL, as a work run does, even while journals are still pending (they
// are applied to the built file in step 3). Only reads Turso.
const log=value=>console.log(JSON.stringify(value))
let client,db,exit=0
try{
 ({client}=await connectCatalogDatabase(process.env,{authorization:'read-only'}))
 log({phase:'pending',journals:(await client.execute("SELECT count(*) n FROM _catalog_worker_journal WHERE state IN ('ready','publishing')")).rows[0].n})
 const snapshot=JSON.parse(await readFile(new URL('../data/turso-worker-pg-schema.json',import.meta.url),'utf8'))
 db=new pg.Client({connectionString:process.env.WORKER_PG_URL});await db.connect()
 const started=Date.now()
 await prepareWorkerDatabase({client,snapshot,executeSql:sql=>db.query(sql),authenticatorPassword:process.env.WORKER_AUTHENTICATOR_PASSWORD,log})
 log({phase:'restored',minutes:Math.round((Date.now()-started)/60000)})
}catch(error){console.error(safeTursoError(error));exit=1}
finally{client?.close();await db?.end().catch(()=>{});process.exitCode=exit}
