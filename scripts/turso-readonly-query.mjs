// Runs one read-only SELECT on the Turso catalogue (read-only token) and
// prints the rows as JSON lines. For diagnosis: keep queries bounded (LIMIT).
import {connectCatalogDatabase} from './turso-worker-runtime.mjs'
const sql=String(process.env.QUERY||'').trim()
if(!/^(select|with)\b/i.test(sql)||/;\s*\S/.test(sql))throw Error('Solo una singola SELECT.')
const {client}=await connectCatalogDatabase(process.env,{authorization:'read-only',expiration:'1h'})
try{
 const result=await client.execute(sql)
 for(const row of result.rows.slice(0,500))console.log(JSON.stringify(Object.fromEntries(result.columns.map(c=>[c,row[c]]))))
 console.log(JSON.stringify({rows:result.rows.length}))
}finally{client.close()}
