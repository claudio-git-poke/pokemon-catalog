// Traits read from the official Asian card pages (asia.pokemon-card.com, Thai
// and Indonesian) for cards of that source without traits and without twins:
// stage, card type, Pokémon type, HP, regulation mark and illustrator.
import {createClient} from '@supabase/supabase-js'
import {readFile} from 'node:fs/promises'
import {runPageTraits,pageFetcher,slug} from './limitless-traits.mjs'
const field=(html,re)=>(String(html).match(re)?.[1]||'').replace(/\s+/g,' ').trim()
const STAGES=[[/^(basic|พื้นฐาน)$/i,'basic'],[/^(stage ?1|ร่าง ?1)$/i,'stage-1'],[/^(stage ?2|ร่าง ?2)$/i,'stage-2'],[/^vmax$/i,'vmax'],[/^vstar$/i,'vstar'],[/^v-union$/i,'v-union'],[/^break$/i,'break'],[/^mega$/i,'mega'],[/^(restored|ฟื้นคืน)$/i,'restored']]
const TRAINERS=[[/supporter|ซัพพอร์ต/i,'supporter'],[/stadium|สเตเดียม/i,'stadium'],[/tool|ทูล|alat/i,'tool'],[/item|ไอเท็ม/i,'item'],[/special|พิเศษ|spesial/i,'special-energy'],[/energ|พลังงาน/i,'basic-energy']]
export function parseAsiaCard(html){
 const page=String(html||''),tags=[]
 const stage=field(page,/class="evolveMarker">([\s\S]*?)<\/span>/)
 if(stage){tags.push('card-type:pokemon');const s=STAGES.find(([re])=>re.test(stage));if(s)tags.push(`stage:${s[1]}`)}
 else{const header=field(page,/class="commonHeader">([^<]*)</);const t=TRAINERS.find(([re])=>re.test(header));if(t)tags.push(`card-type:${t[1]}`)}
 const hp=field(page,/class="number">\s*(\d+)/);if(stage&&hp)tags.push(`hp:${hp}`)
 const type=field(page,/various_images\/energy\/([A-Za-z]+)\.png/);if(stage&&type)tags.push(`type:${type.toLowerCase()}`)
 const mark=field(page,/class="alpha">\s*([A-Z])\s*</);if(mark)tags.push(`regulation:${mark.toLowerCase()}`)
 const artist=field(page,/illustratorName=([^"&]+)/);if(artist){try{tags.push(`illustrator:${slug(decodeURIComponent(artist))}`)}catch{}}
 return [...new Set(tags.filter(t=>!t.endsWith(':')))]
}
export const runAsiaTraits=options=>runPageTraits({...options,prefix:'asia-official:',parse:parseAsiaCard,checkKey:'asia_checked',label:'Tag dai siti ufficiali asiatici'})
if(import.meta.url===`file://${process.argv[1]}`){
 const db=createClient(process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}})
 const {sets}=JSON.parse(await readFile(new URL('../data/set-sheets.json',import.meta.url),'utf8'))
 console.log(JSON.stringify(await runAsiaTraits({db,sheets:sets,minutes:Number(process.env.ASIA_TRAITS_MINUTES||15),fetchPage:pageFetcher('asia.pokemon-card.com')})))
}
