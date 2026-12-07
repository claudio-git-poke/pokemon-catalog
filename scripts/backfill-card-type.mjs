// Worker step (every work run, until nothing is left): the card type
// (Supporter, Item, Tool, Stadium, basic/special Energy) for TCGdex entries
// stored before it was read (7 December 2026). It comes from the trainer or
// energy kind already saved in the entry's source data, with no new download;
// only entries without any card-type tag are written.
import {createClient} from '@supabase/supabase-js'
import {cardTypeTags} from './card-metadata-tags.mjs'
import {retry} from './run-twin-traits.mjs'

export function planCardTypes(rows){
 const out=[]
 for(const row of rows){
  const tags=row.tags||[],p=row.source_payload||{}
  if(tags.some(t=>String(t).startsWith('card-type:')))continue
  const add=cardTypeTags({trainerType:p.trainerType,energyType:p.energyType,category:p.category},p.source_language||'en')
  if(add.length)out.push({entry_key:row.entry_key,tags:[...new Set([...tags,...add])].sort()})
 }
 return out
}

export async function backfillCardTypes({db,log=console.log,size=1000,minutes=15}){
 const deadline=Date.now()+minutes*60000,summary={read:0,written:0}
 for(const field of ['trainerType','energyType']){
  let after=''
  while(Date.now()<deadline){
   const rows=await retry(async()=>{
    const {data,error}=await db.from('catalog_search_entries').select('entry_key,tags,source_payload').not(`source_payload->>${field}`,'is',null).gt('entry_key',after).order('entry_key').limit(size)
    if(error)throw Error(error.message);return data
   })
   if(!rows.length)break
   summary.read+=rows.length;after=rows.at(-1).entry_key
   for(const {entry_key,tags} of planCardTypes(rows)){
    await retry(async()=>{const {error}=await db.from('catalog_search_entries').update({tags}).eq('entry_key',entry_key);if(error)throw Error(error.message)})
    summary.written++
   }
   if(rows.length<size)break
  }
 }
 summary.stopped=Date.now()>=deadline
 await log(`Tipo di carta dalle fonti: ${summary.written} voci completate su ${summary.read} lette${summary.stopped?'; tempo finito, il resto alla prossima esecuzione':''}.`)
 return summary
}

if(import.meta.url===`file://${process.argv[1]}`){
 const url=process.env.NEXT_PUBLIC_SUPABASE_URL,secret=process.env.SUPABASE_SERVICE_ROLE_KEY
 if(!url||!secret)throw Error('Configurare URL e SERVICE_ROLE_KEY del PostgREST locale.')
 const db=createClient(url,secret,{auth:{persistSession:false,autoRefreshToken:false}})
 console.log(JSON.stringify(await backfillCardTypes({db})))
}
