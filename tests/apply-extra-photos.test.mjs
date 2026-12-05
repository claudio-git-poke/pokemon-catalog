import test from 'node:test'
import assert from 'node:assert/strict'
import {gunzipSync} from 'node:zlib'
import {readFileSync} from 'node:fs'
import {planExtraPhotos,photoExists,applyExtraPhotos,loadExtraPhotos,SOURCES} from '../scripts/apply-extra-photos.mjs'

const card=(id,extra={})=>({id,sigla:'BASE1@DE',numero:id,source_uid:`tcgdex:de:base1-${id}`,image_status:'missing',image_url:null,image_source:null,manual_overrides:{},...extra})
const entry=(id,extra={})=>({id,sigla:'BASE1@DE',numero:id,uid:`tcgdex:de:base1-${id}`,url:`https://media.example/${id}.jpg`,source:'bisafans',...extra})

test('only cards still without a photo, unchanged and not chosen by hand, get the photo',()=>{
 const cards=[
  card(1),
  card(2,{image_status:'placeholder',image_url:'https://ref/en.png',image_source:'reference:EN'}),
  card(3,{image_status:'found',image_url:'https://other/3.png',image_source:'tcgdex'}),
  card(4,{manual_overrides:{image_url:'x'}}),
  card(5,{numero:6}),
  card(6,{source_uid:'tcgdex:de:base1-99'}),
  card(8,{image_status:'found',image_url:'https://media.example/8.jpg',image_source:'bisafans'}),
  card(9,{image_status:'found',image_url:'https://wrong/114.webp',image_source:'tcgdex'}),
  card(10,{image_status:'found',image_url:'https://right-already/10.webp',image_source:'tcgdex'}),
  card(11,{source_uid:null})
 ]
 const entries=[entry(1),entry(2),entry(3),entry(4),entry(5),entry(6),entry(7),entry(8),
  entry(9,{replace:'https://wrong/114.webp'}),entry(10,{replace:'https://wrong/114.webp'}),entry(11,{uid:null})]
 const {apply,skipped}=planExtraPhotos(entries,cards)
 assert.deepEqual(apply.map(a=>a.card.id),[1,2,9,11])
 assert.deepEqual(skipped,{gone:1,changed:2,manual:1,done:3})
})

test('an image counts only if it answers 200 with an image that is not the card back',async()=>{
 const reply=(status,type,size)=>async()=>({status,headers:new Map([['content-type',type],['content-length',size==null?null:String(size)]])})
 assert.equal(await photoExists('https://x/1.jpg',{fetchImpl:reply(200,'image/jpeg',150000)}),true)
 assert.equal(await photoExists('https://x/1.jpg',{fetchImpl:reply(200,'image/jpeg',null)}),true)
 assert.equal(await photoExists('https://x/1.jpg',{fetchImpl:reply(200,'image/jpeg',106765)}),false,'Bisafans card back')
 assert.equal(await photoExists('https://x/1.jpg',{fetchImpl:reply(200,'image/jpeg',43)}),false)
 assert.equal(await photoExists('https://x/1.jpg',{fetchImpl:reply(200,'text/html',50000)}),false)
 assert.equal(await photoExists('https://x/1.jpg',{fetchImpl:reply(404,'image/jpeg',50000)}),false)
 assert.equal(await photoExists('https://x/1.jpg',{fetchImpl:async()=>{throw Error('offline')}}),false)
})

function fakeDb(rows){
 const writes=[]
 return {writes,from(){
  const filters=[];let patch=null
  const q={
   select(){return q},
   in(k,v){filters.push(r=>v.includes(r[k]));return q},
   gt(k,v){filters.push(r=>r[k]>v);return q},
   order(){return q},
   limit(n){return Promise.resolve({data:rows.filter(r=>filters.every(f=>f(r))).slice(0,n),error:null})},
   update(p){patch=p;return q},
   eq(k,v){filters.push(r=>r[k]===v);return q},
   is(k,v){filters.push(r=>r[k]===v);return q},
   then(resolve){
    for(const r of rows.filter(r=>filters.every(f=>f(r)))){Object.assign(r,patch);writes.push(r.id)}
    resolve({error:null})
   }
  }
  return q
 }}
}

test('the step writes exact photos with their source and leaves unreachable images for later',async()=>{
 const rows=[card(1),card(2,{image_status:'placeholder',image_url:'https://ref/en.png',image_source:'reference:EN'}),card(3)]
 const db=fakeDb(rows)
 const logs=[]
 const entries=[entry(1),entry(2,{source:'pokepedia',url:'https://www.pokepedia.fr/images/2.png'}),entry(3,{url:'https://media.example/missing.jpg'})]
 const exists=async url=>!url.includes('missing')
 const dry=await applyExtraPhotos({db,entries,exists,dryRun:true,log:l=>logs.push(l)})
 assert.equal(dry.waiting,3);assert.deepEqual(db.writes,[])
 const result=await applyExtraPhotos({db,entries,exists,log:l=>logs.push(l)})
 assert.equal(result.written,2);assert.equal(result.unreachable,1)
 assert.deepEqual(result.by_source,{bisafans:1,pokepedia:1})
 assert.deepEqual(rows.map(r=>[r.id,r.image_status,r.image_source]),[[1,'found','bisafans'],[2,'found','pokepedia'],[3,'missing',null]])
 assert.match(logs.at(-1),/2 foto esatte \(Bisafans 1, Poképédia 1\).*1 immagini non raggiungibili/)
 const again=await applyExtraPhotos({db,entries,exists,log:()=>{}})
 assert.equal(again.written,0);assert.equal(again.done,2)
})

test('the published list is valid: known sources, unique cards, https images',()=>{
 const photos=loadExtraPhotos()
 assert.ok(photos.length>1000)
 assert.equal(new Set(photos.map(p=>p.id)).size,photos.length)
 for(const p of photos){
  assert.ok(Object.hasOwn(SOURCES,p.source),p.source)
  assert.match(p.url,/^https:\/\//)
  assert.ok(p.sigla&&Number.isInteger(p.numero))
 }
 const raw=JSON.parse(gunzipSync(readFileSync(new URL('../data/foto-altre-fonti.json.gz',import.meta.url))).toString('utf8'))
 assert.ok(raw.generated)
})
