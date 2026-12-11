import {stat} from 'node:fs/promises'
import {createReadStream} from 'node:fs'
import {Readable} from 'node:stream'
import {createPlatform,platformConfiguration,ensureGroup,uploadDatabaseFile,validDatabaseName} from './turso-platform.mjs'
import {sqliteFileClient} from './sqlite-file-client.mjs'
import {safeTursoError} from './turso-client.mjs'
// Full reload, step 4 (only with the explicit confirmation): the free plan has
// room for one copy only, so the current database is DELETED and the built
// file is uploaded under the same name (same address for the site and the
// worker). The file stays in this job until the remote copy is verified.
const log=value=>console.log(JSON.stringify(value))
const sleep=ms=>new Promise(r=>setTimeout(r,ms))
const file=process.env.CATALOG_FILE||'/tmp/pokemon-catalog.db'
let exit=0
async function counts(client){
 const tables=(await client.execute("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE '\\_copy\\_%' ESCAPE '\\' ORDER BY name")).rows.map(r=>String(r.name))
 const out={}
 for(const t of tables)out[t]=Number((await client.execute(`SELECT count(*) n FROM "${t}"`)).rows[0].n)
 return out
}
try{
 const name=validDatabaseName(process.env.TURSO_DATABASE_NAME||'')
 if(process.env.CONFIRM!==name)throw Error('Conferma mancante: scrivere il nome del database da sostituire ('+name+').')
 const local=sqliteFileClient(file)
 const check=(await local.execute('PRAGMA quick_check')).rows[0]
 if(Object.values(check)[0]!=='ok')throw Error('File non integro: '+JSON.stringify(check))
 const pending=Number((await local.execute("SELECT count(*) n FROM _catalog_worker_journal WHERE state IN ('ready','publishing')")).rows[0].n)
 if(pending)throw Error('Il file ha ancora archivi da applicare.')
 const expected=await counts(local);local.checkpoint();local.close()
 const size=(await stat(file)).size
 log({phase:'file-checked',bytes:size,tables:Object.keys(expected).length,cards:expected._copy_cards})
 // Free plan: 5 GiB. Checked before deleting anything.
 const limit=Number(process.env.TURSO_STORAGE_LIMIT_BYTES||5*1024**3)*0.97
 if(size>limit)throw Error(`File di ${(size/1024**3).toFixed(2)} GiB: troppo grande per lo spazio gratuito di Turso. Database non toccato.`)
 const platform=createPlatform(platformConfiguration())
 log({phase:'usage-before',...await platform.usage()})
 if(!(await platform.databases()).some(d=>d.Name===name))log({phase:'already-deleted',database:name})
 else{await platform.deleteDatabase(name);log({phase:'deleted',database:name})}
 for(let i=0;i<30&&(await platform.databases()).some(d=>d.Name===name);i++)await sleep(10000)
 const group=await ensureGroup(platform,log)
 await sleep(20000)
 let database
 for(let i=0;i<12&&!database;i++){try{database=await platform.createUploadDatabase(name,group)}catch(error){log({phase:'create-retry',error:safeTursoError(error).slice(0,120)});await sleep(15000)}}
 if(!database)throw Error('Creazione del database non riuscita: il file è ancora in questo giro, rilanciare solo il caricamento.')
 const jwt=await platform.databaseToken(name)
 log({phase:'uploading',database:name,hostname:database.Hostname,bytes:size})
 // A database just created may not be routed yet (HTTP 503 "route changed"): wait and retry.
 for(let attempt=1;;attempt++){
  try{await uploadDatabaseFile({hostname:database.Hostname,jwt,body:Readable.toWeb(createReadStream(file)),size});break}
  catch(error){if(attempt>=12||!/HTTP (502|503|504)/.test(error.message))throw error;log({phase:'upload-retry',attempt,error:error.message.slice(0,120)});await sleep(30000)}
 }
 const {createClient}=await import('@libsql/client/web')
 const remote=createClient({url:'libsql://'+database.Hostname,authToken:jwt})
 let got
 for(let i=0;i<30&&!got;i++){try{got=await counts(remote)}catch(error){log({phase:'waiting-database',error:safeTursoError(error).slice(0,120)});await sleep(10000)}}
 remote.close()
 const diff=Object.keys(expected).filter(t=>got?.[t]!==expected[t])
 if(!got||diff.length)throw Error('Verifica non riuscita su: '+diff.join(', '))
 log({phase:'uploaded-and-verified',database:name,hostname:database.Hostname,cards:got._copy_cards,usage:await platform.usage()})
}catch(error){console.error(safeTursoError(error));exit=1}
process.exitCode=exit
