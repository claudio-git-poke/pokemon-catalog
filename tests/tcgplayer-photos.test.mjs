import {test} from 'node:test'
import assert from 'node:assert/strict'
import {matchGroup,productNumber,productName,imageOf,runTcgplayerPhotos} from '../scripts/tcgplayer-photos.mjs'
import {chooseGroup} from '../scripts/build-tcgplayer-groups.mjs'

const product=(id,name,number,extra=[])=>({productId:id,name,extendedData:[...(number?[{name:'Number',value:number}]:[]),{name:'Rarity',value:'Common'},...extra]})

test('numbers and names are read from TCGplayer products',()=>{
 assert.equal(productNumber(product(1,'x','018/128')),18)
 assert.equal(productNumber(product(1,'x','HGSS16')),16)
 assert.equal(productNumber(product(1,'x',null)),null)
 assert.equal(productName({name:'Alakazam - 084/128'}),'Alakazam')
 assert.equal(productName({name:'Plusle - HGSS16'}),'Plusle')
 assert.equal(imageOf({productId:575946}),'https://tcgplayer-cdn.tcgplayer.com/product/575946_in_1000x1000.jpg')
})

test('cards match on number and Pokémon, on a unique Pokémon, or by number for trainers in close groups',()=>{
 const products=[product(1,'Abra','018/128'),product(2,'Alakazam - 084/128','084/128'),product(3,'Pikachu',null),product(4,'Bill','091/102'),product(5,'Booster Box',null,[])]
 products[4].extendedData=[]
 const cards=[{id:1,numero:18,nome:'ケーシィ'},{id:2,numero:84,nome:'Raichu'},{id:3,numero:5,nome:'ピカチュウ'},{id:4,numero:91,nome:'Bill'},{id:5,numero:91,nome:'Bill-xx'}]
 const strict=matchGroup(cards,products)
 assert.deepEqual(strict.matches.map(m=>[m.card.id,m.product.productId,m.how]),[[1,1,'number'],[3,3,'species'],[4,4,'name']])
 assert.equal(strict.pokemon,3);assert.equal(strict.agree,2)
 const loose=matchGroup(cards,products,{loose:true})
 assert.ok(loose.matches.some(m=>m.card.id===5&&m.how==='number-only'))
})

test('the group named with the set code and the plain printing win',()=>{
 const cards=[1,2,3,4,5].map(n=>({id:n,numero:n,nome:['Bulbasaur','Ivysaur','Venusaur','Charmander','Charmeleon'][n-1]}))
 const prods=cards.map(c=>product(c.id,c.nome,String(c.numero).padStart(3,'0')+'/102'))
 const groups=[{groupId:1,name:'Base Set (Shadowless)',category:3,products:prods},{groupId:2,name:'Base Set',category:3,products:prods},{groupId:3,name:'Jumbo Cards',category:3,products:prods}]
 assert.equal(chooseGroup(cards,groups,{sigla:'BASE1@DE'}).chosen.name,'Base Set')
 const coded=[{groupId:4,name:'M6a: Reprints',category:85,products:prods},{groupId:5,name:'S8a: 25th Anniversary Collection',category:85,products:prods.slice(0,3)}]
 assert.equal(chooseGroup(cards,coded,{sigla:'S8A@JP'}).chosen.name,'S8a: 25th Anniversary Collection')
 assert.equal(chooseGroup(cards,[{groupId:6,name:'Black and White Promos',category:3,products:prods}],{sigla:'2013BW@FR'}).chosen,null,"a McDonald's year needs that year's group")
})

test('same-language photos are exact, photos in another language are not used, never over a photo',async()=>{
 const rows=[
  {id:1,sigla:'E1@JP',lingua:'JP',numero:18,nome:'Abra',image_status:'placeholder',image_url:null,image_source:null,manual_overrides:{}},
  {id:2,sigla:'E1@JP',lingua:'JP',numero:84,nome:'Alakazam',image_status:'placeholder',image_url:'r.png',image_source:'reference:EN',manual_overrides:{}},
  {id:3,sigla:'EX3@DE',lingua:'DE',numero:4,nome:'Libelldra',image_status:'missing',image_url:null,image_source:null,manual_overrides:{}},
  {id:4,sigla:'EX3@DE',lingua:'DE',numero:38,nome:'Ninjask',image_status:'placeholder',image_url:'twin.png',image_source:'reference:INT',manual_overrides:{}},
  {id:5,sigla:'EX3@DE',lingua:'DE',numero:39,nome:'Pikachu',image_status:'found',image_url:'ok.png',image_source:'tcgdex',manual_overrides:{}}]
 const updates=[]
 const db={from(){const q={f:[],select(){return q},in(k,v){q.f.push(r=>v.includes(r[k]));return q},gt(k,v){q.f.push(r=>r[k]>v);return q},order(){return q},limit(n){return Promise.resolve({data:rows.filter(r=>q.f.every(f=>f(r))).slice(0,n),error:null})},
  update(patch){const u={f:[],eq(k,v){u.f.push(r=>r[k]===v);return u},in(k,v){u.f.push(r=>v.includes(r[k]));const hit=rows.filter(r=>u.f.every(f=>f(r)));for(const r of hit)Object.assign(r,patch);updates.push(...hit.map(r=>r.id));return Promise.resolve({data:hit,error:null})}};return u}};return q}}
 const lists={'https://tcgcsv.com/tcgplayer/85/10/products':[product(101,'Abra','018/128'),product(102,'Alakazam - 084/128','084/128')],'https://tcgcsv.com/tcgplayer/3/20/products':[product(201,'Flygon - 4/97','4/97'),product(202,'Ninjask','38/97'),product(203,'Pikachu','39/97')]}
 const mapping={'E1@JP':{category:85,group:10,ratio:1},'EX3@DE':{category:3,group:20,ratio:1}}
 const logs=[]
 const stats=await runTcgplayerPhotos({db,mapping,fetchJson:async u=>lists[u],exists:async()=>true,log:l=>logs.push(l)})
 assert.deepEqual(updates.sort(),[1,2])
 assert.deepEqual([rows[0].image_status,rows[0].image_source],['found','tcgplayer'])
 assert.deepEqual([rows[1].image_status,rows[1].image_source],['found','tcgplayer'],'an exact photo replaces a reference')
 assert.deepEqual([rows[2].image_url,rows[2].image_status,rows[2].image_source],[null,'missing',null],'a German card keeps the card back: no English photo')
 assert.equal(rows[3].image_url,'twin.png');assert.equal(rows[4].image_url,'ok.png')
 assert.equal(stats.exact,2);assert.equal(stats.references,0);assert.match(logs[0],/2 foto esatte e 0 di riferimento/)
})

test('old promo lists with running numbers match by name, or by name within 8 numbers',async()=>{
 const {matchByName}=await import('../scripts/tcgplayer-photos.mjs')
 assert.equal(productName({name:'Snorlax GX - 001/SM-P'}),'Snorlax GX')
 const products=[product(1,'Snorlax GX - 001/SM-P','001/SM-P'),product(2,'Pikachu - 003/SM-P','003/SM-P'),product(3,'Pikachu - 040/SM-P','040/SM-P'),product(4,'Pikachu - 044/SM-P','044/SM-P')]
 const cards=[{id:1,numero:2,nome:'Snorlax GX'},{id:2,numero:4,nome:'Pikachu'},{id:3,numero:42,nome:'Pikachu'},{id:4,numero:90,nome:'Mew'}]
 const {matches}=matchByName(cards,products)
 assert.deepEqual(matches.map(m=>[m.card.id,m.product.productId,m.how]),[[1,1,'name'],[2,2,'name-near']],'two Pikachu within 8 numbers of card 3: ambiguous, skipped')
})

test('unreadable vintage names match on number and set size, checked against HP and type',async()=>{
 const {matchVerified,cardFacts}=await import('../scripts/tcgplayer-photos.mjs')
 const pk=(id,name,number,hp,type)=>product(id,name,number,[{name:'HP',value:String(hp)},{name:'CardType',value:type}])
 const products=[pk(1,'Alakazam - 084/128','084/128',100,'Psychic'),pk(2,'Venusaur - 097/128','097/128',100,'Grass'),pk(3,'Venusaur - 097/128 (No Rarity Symbol)','097/128',100,'Grass'),pk(4,'Gengar - 085/128','085/128',90,'Psychic'),product(5,'Bill','060/128',[{name:'CardType',value:'Trainer'}]),pk(6,'Abra','018/130',40,'Psychic')]
 const facts=new Map([[1,cardFacts({hp:100,types:['Psychic'],set:{cardCount:{official:128}}})],[2,cardFacts(JSON.stringify({hp:100,types:['Grass'],set:{cardCount:{official:128}}}))],[3,cardFacts({hp:80,types:['Psychic'],set:{cardCount:{official:128}}})],[4,cardFacts({trainerType:'Item',set:{cardCount:{official:128}}})],[5,cardFacts({hp:40,types:['Psychic'],set:{cardCount:{official:128}}})]])
 const cards=[{id:1,numero:84,nome:'アラカザム'},{id:2,numero:97,nome:'金星'},{id:3,numero:85,nome:'ジェンガー'},{id:4,numero:60,nome:'ビルのメンテナンス'},{id:5,numero:18,nome:'アブラ'},{id:6,numero:84,nome:'no facts'}]
 const {matches}=matchVerified(cards,products,facts)
 assert.deepEqual(matches.map(m=>[m.card.id,m.product.productId,m.how]),[[1,1,'verified-number'],[2,2,'verified-number'],[4,5,'verified-number']],'plain printing wins; HP 80 vs 90 and a different set size are rejected')
 assert.equal(cardFacts('not json'),null)
})

test('unnumbered vintage sets match when HP, type, stage and rarity are unique on both sides',async()=>{
 const {matchVerified,cardFacts}=await import('../scripts/tcgplayer-photos.mjs')
 const pk=(id,name,hp,type,stage,rarity)=>({productId:id,name,extendedData:[{name:'HP',value:String(hp)},{name:'CardType',value:type},{name:'Stage',value:stage},{name:'Rarity',value:rarity}]})
 const products=[pk(1,'Cyndaquil',50,'Fire','Basic','Common'),pk(2,'Typhlosion',100,'Fire','Stage 2','Holo Rare'),pk(3,'Sentret',40,'Colorless','Basic','Common'),pk(4,'Pidgey',40,'Colorless','Basic','Common'),pk(5,'Magby',30,'Fire','Baby','Rare')]
 const f=(hp,type,stage,rarity)=>cardFacts({hp,types:[type],stage,rarity})
 const facts=new Map([[1,f(50,'Fire','Basic','Common')],[2,f(100,'Fire','Stage2','Rare Holo')],[3,f(40,'Colorless','Basic','Common')],[4,f(30,'Fire','Baby','Rare')],[5,f(30,'Fire','Baby','Rare')],[6,cardFacts({trainerType:'Item'})]])
 const cards=[1,2,3,4,5,6].map(id=>({id,numero:id,nome:'?'}))
 const {matches}=matchVerified(cards,products,facts)
 assert.deepEqual(matches.map(m=>[m.card.id,m.product.productId,m.how]),[[1,1,'verified-stats'],[2,2,'verified-stats']],'two products with the same stats, or two of our cards, are skipped')
})

test("McDonald's of every year match on name and printed number across the year groups",async()=>{
 const {matchDenominator}=await import('../scripts/tcgplayer-photos.mjs')
 const products=[product(1,'Bulbasaur - 1/25','001/025'),product(2,'Sprigatito','001/015'),product(3,'Ledyba - 1/15','001/015'),product(4,'Caterpie - 1/12','001/012'),product(5,'Pikachu - 4/12','004/012'),product(6,'Pikachu','007/015')]
 const cards=[{id:1,numero:1,nome:'Holofoil Bulbasaur (1/25 McDonald’s McDonalds Collection)'},{id:2,numero:1,nome:'Bulbasaur (1/25 McDonald’s McDonalds Collection)'},{id:3,numero:1,nome:'Ledyba (1/15 McDonald’s McDonalds Collection)'},{id:4,numero:1,nome:'Caterpie (1/12 McDonald’s McDonalds Collection)'},{id:5,numero:7,nome:'Pikachu (7/12 McDonald’s McDonalds Collection)'},{id:6,numero:2,nome:'Sprigatito (1/15 McDonald’s McDonalds Collection)'}]
 const {matches}=matchDenominator(cards,products)
 assert.deepEqual(matches.map(m=>[m.card.id,m.product.productId]),[[1,1],[2,1],[3,3],[4,4]],'holo shares the product; another year or another number never matches')
})

test('the photo step reads card facts from the search entries and fetches every group of a set',async()=>{
 const tables={cards:[
  {id:1,sigla:'E1@JP',lingua:'JP',numero:84,nome:'アラカザム',image_status:'placeholder',image_url:null,image_source:null,manual_overrides:{}},
  {id:2,sigla:'MCD@EN',lingua:'EN',numero:1,nome:'Ledyba (1/15 McDonald’s McDonalds Collection)',image_status:'placeholder',image_url:null,image_source:null,manual_overrides:{}}],
  catalog_search_entries:[{card_id:1,source_payload:{hp:100,types:['Psychic'],set:{cardCount:{official:128}}}}]}
 const db={from(table){const rows=tables[table];const q={f:[],select(){return q},in(k,v){q.f.push(r=>v.includes(r[k]));return q},gt(k,v){q.f.push(r=>r[k]>v);return q},order(){return q},limit(n){return Promise.resolve({data:rows.filter(r=>q.f.every(f=>f(r))).slice(0,n),error:null})},
  update(patch){const u={f:[],eq(k,v){u.f.push(r=>r[k]===v);return u},in(k,v){u.f.push(r=>v.includes(r[k]));const hit=rows.filter(r=>u.f.every(f=>f(r)));for(const r of hit)Object.assign(r,patch);return Promise.resolve({data:hit,error:null})}};return u}};return q}}
 const pk=(id,name,number,hp,type)=>product(id,name,number,[{name:'HP',value:String(hp)},{name:'CardType',value:type}])
 const lists={'https://tcgcsv.com/tcgplayer/85/10/products':[pk(101,'Alakazam - 084/128','084/128',100,'Psychic')],'https://tcgcsv.com/tcgplayer/3/30/products':[product(301,'Sprigatito','001/015')],'https://tcgcsv.com/tcgplayer/3/31/products':[product(311,'Ledyba - 1/15','001/015')]}
 const mapping={'E1@JP':{category:85,group:10,ratio:0.9},'MCD@EN':{category:3,groups:[30,31],mode:'denominator'}}
 const stats=await runTcgplayerPhotos({db,mapping,fetchJson:async u=>lists[u],exists:async()=>true,log:()=>{}})
 assert.equal(stats.exact,2)
 assert.equal(tables.cards[0].image_url,imageOf({productId:101}))
 assert.equal(tables.cards[1].image_url,imageOf({productId:311}))
})
