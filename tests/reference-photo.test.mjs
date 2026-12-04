import {test} from 'node:test'
import assert from 'node:assert/strict'
import {referenceLanguage} from '../src/lib/reference-photo.mjs'
test('only labelled placeholders with a photo are reference photos',()=>{
 assert.equal(referenceLanguage({image_status:'placeholder',image_url:'x.png',image_source:'reference:EN'}),'EN')
 assert.equal(referenceLanguage({image_status:'placeholder',image_url:'x.png',image_source:'reference:CHN-T'}),'CHN-T')
 assert.equal(referenceLanguage({image_status:'found',image_url:'x.png',image_source:'reference:EN'}),null)
 assert.equal(referenceLanguage({image_status:'placeholder',image_url:null,image_source:'reference:EN'}),null)
 assert.equal(referenceLanguage({image_status:'placeholder',image_url:'x.png',image_source:'pokumon'}),null)
 assert.equal(referenceLanguage(null),null)
})

test('a card shows only a photo in its own language; INT and EN are both English',async()=>{
 const {sameLanguage,referenceAllowed}=await import('../src/lib/reference-photo.mjs')
 assert.equal(sameLanguage('INT','EN'),true);assert.equal(sameLanguage('EN','INT'),true);assert.equal(sameLanguage('JP','JP'),true)
 assert.equal(sameLanguage('CHN','CHN-T'),false);assert.equal(sameLanguage('ES','ES-LA'),false);assert.equal(sameLanguage('und','und'),false);assert.equal(sameLanguage('DE',null),false)
 for(const [card,photo] of [['CHN','CHN-T'],['CHN','JP'],['DE','EN'],['KOR','JP'],['INT','EN']])assert.equal(referenceAllowed(card,photo),false)
})

test('the worker step takes reference photos away and keeps same-language ones as exact photos',async()=>{
 const {clearReferencePhotos,planReferenceCleanup}=await import('../scripts/clear-reference-photos.mjs')
 const {PGlite}=await import('@electric-sql/pglite')
 const {postgresClient}=await import('./helpers/postgres-client.mjs')
 const pg=new PGlite();try{
  await pg.exec(`create table cards(id bigint primary key,lingua text,image_status text,image_url text,image_source text,image_last_error text,manual_overrides jsonb default '{}');
   insert into cards values
    (1,'DE','placeholder','en.png','reference:EN',null,'{}'),
    (2,'CHN','placeholder','tw.png','reference:CHN-T',null,'{}'),
    (3,'INT','placeholder','en.png','reference:EN',null,'{}'),
    (4,'IT','placeholder','en.png','reference:EN',null,'{"image_url":"x"}'),
    (5,'FR','found','fr.png','tcgdex',null,'{}'),
    (6,'und','placeholder','en.png','reference:EN',null,'{}'),
    (7,'ES','placeholder',null,null,null,'{}');`)
  const db=postgresClient(pg),logs=[]
  const dry=await clearReferencePhotos({db,dryRun:true,log:l=>logs.push(l)})
  assert.deepEqual([dry.references,dry.cleared,dry.promoted,dry.manual],[5,3,1,1])
  assert.equal((await pg.query("select count(*)::int n from cards where image_source like 'reference:%'")).rows[0].n,5,'a dry run changes nothing')
  await clearReferencePhotos({db,log:l=>logs.push(l),size:2})
  const rows=Object.fromEntries((await pg.query('select id,image_url,image_status,image_source from cards order by id')).rows.map(r=>[r.id,[r.image_url,r.image_status,r.image_source]]))
  assert.deepEqual(rows[1],[null,'placeholder',null]);assert.deepEqual(rows[2],[null,'placeholder',null]);assert.deepEqual(rows[6],[null,'placeholder',null])
  assert.deepEqual(rows[3],['en.png','found','twin'],'English photo on an English card becomes exact')
  assert.deepEqual(rows[4],['en.png','placeholder','reference:EN'],'a photo chosen by hand stays')
  assert.deepEqual(rows[5],['fr.png','found','tcgdex']);assert.deepEqual(rows[7],[null,'placeholder',null])
  assert.match(logs[0],/3 foto di un'altra lingua tolte \(torna il dorso\), 1 già nella stessa lingua diventate foto esatte, 1 lasciate perché scelte a mano/)
  assert.deepEqual(planReferenceCleanup([]),{promote:[],clear:[],manual:0})
 }finally{await pg.close()}
})
