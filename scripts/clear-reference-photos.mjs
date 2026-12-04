// Worker step (every work run): a card shows only a photo in its own language
// (decision of 4 December 2026). A reference photo from another language is
// taken away and the card shows the card back placeholder again; a reference
// that is in fact in the same language (an EN photo on an INT card: both
// English) becomes an exact photo. Photos chosen by hand are never touched.
// DRY_RUN=true only counts.
import {createClient} from '@supabase/supabase-js'
import {loadAll,retry} from './run-twin-traits.mjs'
import {referenceAllowed,referenceLanguage,sameLanguage} from '../src/lib/reference-photo.mjs'
const MANUAL=['image_url','image_status','image_source']
const check=async q=>{const {data,error}=await q;if(error)throw Error(error.message);return data}
export function planReferenceCleanup(cards){
 const promote=[],clear=[];let manual=0
 for(const card of cards){
  const lang=referenceLanguage(card)
  if(!lang||referenceAllowed(card.lingua,lang))continue
  if(MANUAL.some(k=>Object.hasOwn(card.manual_overrides||{},k))){manual++;continue}
  ;(sameLanguage(card.lingua,lang)?promote:clear).push(card)
 }
 return {promote,clear,manual}
}
export async function clearReferencePhotos({db,dryRun=false,log=console.log,size=200}){
 const cards=await loadAll(()=>db.from('cards').select('id,lingua,image_status,image_url,image_source,manual_overrides').like('image_source','reference:%'),{key:'id'})
 const plan=planReferenceCleanup(cards)
 const summary={references:cards.length,cleared:plan.clear.length,promoted:plan.promote.length,manual:plan.manual,dry_run:dryRun}
 await log(`Foto solo nella lingua della carta: ${plan.clear.length} foto di un'altra lingua tolte (torna il dorso), ${plan.promote.length} già nella stessa lingua diventate foto esatte${plan.manual?`, ${plan.manual} lasciate perché scelte a mano`:''}.`)
 if(dryRun)return summary
 // Each update repeats the current state as a condition: a card changed in the
 // meantime is left alone.
 for(let i=0;i<plan.clear.length;i+=size){
  const ids=plan.clear.slice(i,i+size).map(c=>c.id)
  await retry(()=>check(db.from('cards').update({image_url:null,image_status:'placeholder',image_source:null}).in('id',ids).eq('image_status','placeholder').like('image_source','reference:%')))
 }
 for(const card of plan.promote)await retry(()=>check(db.from('cards').update({image_status:'found',image_source:'twin',image_last_error:null}).eq('id',card.id).eq('image_status','placeholder').eq('image_source',card.image_source).eq('image_url',card.image_url)))
 return summary
}
if(import.meta.url===`file://${process.argv[1]}`){
 const url=process.env.NEXT_PUBLIC_SUPABASE_URL,secret=process.env.SUPABASE_SERVICE_ROLE_KEY
 if(!url||!secret)throw Error('Configurare URL e SERVICE_ROLE_KEY del PostgREST locale.')
 const db=createClient(url,secret,{auth:{persistSession:false,autoRefreshToken:false}})
 console.log(JSON.stringify(await clearReferencePhotos({db,dryRun:process.env.DRY_RUN==='true'})))
}
