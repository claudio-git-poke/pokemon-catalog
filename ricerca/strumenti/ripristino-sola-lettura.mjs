// Prova dei file di ricerca (16/12/2026): ricarica il catalogo da Turso nel PostgreSQL temporaneo
// del job, come il worker, ma con un token di SOLA LETTURA e senza toccare lo stato del worker
// (nessun turno registrato, nessuna coda, nessuna scrittura su Turso).
// Costa circa una lettura per riga del catalogo (5-6 milioni): si lancia solo a mano.
import {readFile,appendFile} from 'node:fs/promises'
import pg from 'pg'
import {connectCatalogDatabase,prepareWorkerDatabase} from '../../scripts/turso-worker-runtime.mjs'
import {safeTursoError} from '../../scripts/turso-client.mjs'

const log=value=>console.log(JSON.stringify(value))
let client,db,exit=0
try{
 ({client}=await connectCatalogDatabase(process.env,{authorization:'read-only'}))
 const snapshot=JSON.parse(await readFile(new URL('../../data/turso-worker-pg-schema.json',import.meta.url),'utf8'))
 db=new pg.Client({connectionString:process.env.WORKER_PG_URL})
 await db.connect()
 const started=Date.now()
 await prepareWorkerDatabase({client,snapshot,executeSql:sql=>db.query(sql),authenticatorPassword:process.env.WORKER_AUTHENTICATOR_PASSWORD,log})
 log({phase:'restored',minutes:Math.round((Date.now()-started)/60000)})
 if(process.env.GITHUB_OUTPUT)await appendFile(process.env.GITHUB_OUTPUT,'mode=work\n')
}catch(error){console.error(safeTursoError(error));exit=1}
finally{client?.close();await db?.end().catch(()=>{});process.exitCode=exit}
