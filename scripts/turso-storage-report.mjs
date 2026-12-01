// Read-only report of the Turso catalogue: space used by every table and index
// (dbstat, when available), row counts of the largest tables and the index
// definitions, to find what costs storage and writes. Read-only token.
import {connectCatalogDatabase} from './turso-worker-runtime.mjs'
const {client}=await connectCatalogDatabase(process.env,{authorization:'read-only',expiration:'1h'})
const out=value=>console.log(JSON.stringify(value))
try{
 const objects=(await client.execute("SELECT type,name,tbl_name,sql FROM sqlite_master WHERE type IN ('table','index','trigger','view') ORDER BY tbl_name,type,name")).rows
 for(const o of objects)out({type:o.type,name:o.name,table:o.tbl_name,sql:String(o.sql||'').slice(0,500)})
 try{
  const sizes=(await client.execute('SELECT name,sum(pgsize) bytes,count(*) pages FROM dbstat GROUP BY name ORDER BY 2 DESC')).rows
  for(const s of sizes)out({size:s.name,mb:Math.round(Number(s.bytes)/1048576*10)/10,pages:Number(s.pages)})
 }catch(error){out({dbstat:'non disponibile',error:String(error).slice(0,200)})}
}finally{client.close()}
