// Giro a mano "collega asiatiche" (17/12/2026): parte solo se, aggiungendo il massimo che può
// spendere (SCRITTURE, LETTURE), Turso resta sotto il 90% del mese. Nessun altro turno conta.
import {appendFile} from 'node:fs/promises'
import {readTursoUsage,FREE_LIMITS} from '../../scripts/turso-budget.mjs'
import {safeTursoError} from '../../scripts/turso-client.mjs'
const scritture=Number(process.env.SCRITTURE),letture=Number(process.env.LETTURE)
let ok=false
try{
 const u=await readTursoUsage({token:process.env.TURSO_API_TOKEN?.trim(),organization:process.env.TURSO_ORGANIZATION?.trim()})
 ok=u.rows_written+scritture<FREE_LIMITS.rows_written*0.9&&u.rows_read+letture<FREE_LIMITS.rows_read*0.9
 console.log(JSON.stringify({scritte:u.rows_written,lette:u.rows_read,massimo_scritture:scritture,massimo_letture:letture,ok}))
}catch(error){console.error(safeTursoError(error))}
if(process.env.GITHUB_OUTPUT)await appendFile(process.env.GITHUB_OUTPUT,`ok=${ok}\n`)
if(!ok)console.log('Quota insufficiente o non leggibile: niente giro.')
