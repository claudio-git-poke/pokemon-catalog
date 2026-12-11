import {test} from 'node:test'
import assert from 'node:assert/strict'
import {PGlite} from '@electric-sql/pglite'
import {postgresClient} from './helpers/postgres-client.mjs'
import {planFinish,runFinishTags,loadDuplicatePairs} from '../scripts/finish-tags.mjs'

test('finish comes from TCGdex for that card, else from the verified duplicate in the same language',()=>{
 const cards=[{id:1,source_uid:'tcgdex:en:sv08-001'},{id:2,source_uid:'limitless:en:SSP:2'},{id:3,source_uid:'tcgdex:en:sv08-002'},
  {id:4,source_uid:'tcgdex:en:sv08-003'},{id:5,source_uid:'limitless:en:SSP:3'},{id:6,source_uid:'tcgdex:en:sv08-004'}]
 const own=new Map([[3,['finish:normal','finish:reverse']],[6,['finish:holo']]])
 const tcgdex=[{id:1,uid:'tcgdex:en:sv08-001',finishes:['reverse','normal']},{id:4,uid:'tcgdex:en:OTHER',finishes:['holo']},{id:6,uid:'tcgdex:en:sv08-004',finishes:['normal']}]
 const pairs=[{dup:2,keep:3,dup_uid:'limitless:en:SSP:2',keep_uid:'tcgdex:en:sv08-002'},{dup:5,keep:4,dup_uid:null,keep_uid:null}]
 const {plan,stats}=planFinish({cards,own,tcgdex,pairs})
 assert.deepEqual([...plan].map(([id,p])=>[id,p.tags,p.provider]),[[1,['finish:normal','finish:reverse'],'tcgdex'],[2,['finish:normal','finish:reverse'],'duplicate']])
 assert.deepEqual(stats,{tcgdex:1,duplicates:1,rule:0},'changed source id and cards with their own finish are left alone')
})

test('the step writes a separate entry once and removes it when the card gets its own finish',async()=>{
 const pg=new PGlite();try{
  await pg.exec(`create table cards(id bigint primary key,source_uid text,nome text,sigla text,lingua text);
   create table catalog_search_entries(entry_key text primary key,card_id bigint references cards(id) on delete cascade,name text,set_code text,language text,collector_number text,tags text[] default '{}',facts jsonb default '{}',source_url text,source_payload jsonb,verification text,image_url text,label text,search_text text,updated_at timestamptz default now());
   insert into cards values(1,'tcgdex:en:sv08-001','Pikachu','SV08@INT','INT');
   insert into catalog_search_entries(entry_key,card_id,tags) values('card:1',1,'{rarity:common}');`)
  const db=postgresClient(pg),tcgdex=[{id:1,uid:'tcgdex:en:sv08-001',finishes:['normal','reverse']}]
  const first=await runFinishTags({db,tcgdex,pairs:[],log:()=>{}})
  assert.equal(first.to_write,1)
  assert.deepEqual((await pg.query(`select tags from catalog_search_entries where entry_key='finish:1'`)).rows[0].tags,['finish:normal','finish:reverse'])
  assert.equal((await runFinishTags({db,tcgdex,pairs:[],log:()=>{}})).to_write,0)
  await pg.exec(`insert into catalog_search_entries(entry_key,card_id,tags) values('tcgdex:1:x',1,'{finish:holo}')`)
  assert.equal((await runFinishTags({db,tcgdex,pairs:[],log:()=>{}})).stale,1)
  assert.equal((await pg.query(`select count(*)::int n from catalog_search_entries where entry_key='finish:1'`)).rows[0].n,0)
 }finally{await pg.close()}
})

test('the verified duplicate list is read with its source ids',()=>{
 const pairs=loadDuplicatePairs()
 assert.ok(pairs.length>80000);assert.ok(Number.isInteger(pairs[0].dup)&&Number.isInteger(pairs[0].keep))
})

test('Asian sets from Sun & Moon on: C/U normal, R and above holo; older or unknown left alone',async()=>{
 const {asiaRuleFinish}=await import('../scripts/finish-tags.mjs')
 assert.deepEqual(asiaRuleFinish({lingua:'JP',sigla:'SV2A@JP'},['rarity:c']),['finish:normal'])
 assert.deepEqual(asiaRuleFinish({lingua:'KOR',sigla:'S12A@KOR'},['rarity:sar']),['finish:holo'])
 assert.deepEqual(asiaRuleFinish({lingua:'CHN-T',sigla:'AS5A@CHN-T'},['rarity:rare-rr']),['finish:holo'])
 assert.equal(asiaRuleFinish({lingua:'JP',sigla:'BW1@JP'},['rarity:c']),null,'before Sun & Moon')
 assert.equal(asiaRuleFinish({lingua:'EN',sigla:'SV2A@EN'},['rarity:c']),null,'western card')
 assert.equal(asiaRuleFinish({lingua:'JP',sigla:'SV2A@JP'},[]),null,'no rarity')
 assert.equal(asiaRuleFinish({lingua:'JP',sigla:'SV2A@JP'},['rarity:c','rarity:sr']),null,'contradictory')
 const {plan}=planFinish({cards:[{id:9,sigla:'SV2A@JP',lingua:'JP'}],own:new Map(),rarity:new Map([[9,['rarity:r']]])})
 assert.deepEqual(plan.get(9),{tags:['finish:holo'],provider:'rule',from:'rarity'})
})

test('Asian rarity from TCGdex only where the card has none, and it feeds the finish rule',async()=>{
 const pg=new PGlite();try{
  await pg.exec(`create table cards(id bigint primary key,source_uid text,nome text,sigla text,lingua text);
   create table catalog_search_entries(entry_key text primary key,card_id bigint references cards(id) on delete cascade,name text,set_code text,language text,collector_number text,tags text[] default '{}',facts jsonb default '{}',source_url text,source_payload jsonb,verification text,image_url text,label text,search_text text,updated_at timestamptz default now());
   insert into cards values(1,'asia-official:id:10','Ledyba','SV2A@ID','ID'),(2,'atlas:ja:SV2a-002','x','SV2A@JP','JP');
   insert into catalog_search_entries(entry_key,card_id,tags) values('card:1',1,'{}'),('card:2',2,'{rarity:c}');`)
  const db=postgresClient(pg),rarities=[{id:1,uid:'asia-official:id:10',rarity:'double-rare'},{id:2,uid:'atlas:ja:SV2a-002',rarity:'rare'}]
  const r=await runFinishTags({db,tcgdex:[],pairs:[],rarities,log:()=>{}})
  assert.equal(r.rarity,1)
  const rows=Object.fromEntries((await pg.query(`select entry_key,tags from catalog_search_entries where entry_key like 'rarity-src:%' or entry_key like 'finish:%'`)).rows.map(x=>[x.entry_key,x.tags]))
  assert.deepEqual(rows,{'rarity-src:1':['rarity:double-rare'],'finish:1':['finish:holo'],'finish:2':['finish:normal']})
  assert.equal((await runFinishTags({db,tcgdex:[],pairs:[],rarities,log:()=>{}})).to_write,0)
 }finally{await pg.close()}
})

test('rarity read from the photo is used like TCGdex, TCGdex first',async()=>{
 const {planRarity,loadOcrRarities}=await import('../scripts/finish-tags.mjs')
 const cards=[{id:1,source_uid:'u1'},{id:2,source_uid:'u2'}]
 const plan=planRarity({cards,rarity:new Map(),rarities:[{id:1,uid:'u1',rarity:'rr'},{id:1,uid:'u1',rarity:'sr',via:'ocr'},{id:2,uid:'u2',rarity:'chr',via:'ocr'}]})
 assert.deepEqual([...plan],[[1,{tags:['rarity:rr'],via:'tcgdex'}],[2,{tags:['rarity:chr'],via:'ocr'}]])
 assert.ok(loadOcrRarities().length>300)
})

test('card type deduced from the name only where the card has none',async()=>{
 const {planCardType,loadNameCardTypes}=await import('../scripts/finish-tags.mjs')
 const cards=[{id:1,source_uid:'pokumon:1'},{id:2,source_uid:'pkmncards:2'},{id:3,source_uid:'x'}]
 const plan=planCardType({cards,cardType:new Map([[2,['x']]]),inferred:[{id:1,uid:'pokumon:1',card_type:'item',via:'nome'},{id:2,uid:'pkmncards:2',card_type:'pokemon',via:'specie'},{id:3,uid:'other',card_type:'supporter',via:'nome'}]})
 assert.deepEqual([...plan],[[1,{tags:['card-type:item'],via:'nome'}]])
 assert.ok(loadNameCardTypes().length>10000)
})
