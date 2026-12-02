import {test} from 'node:test'
import assert from 'node:assert/strict'
import {parseList,parseDetail,printedNumber,findAsiaPhotos,runAsiaPhotos} from '../scripts/asia-photos.mjs'

const list=(ids,pages=1,codes=[])=>`<select>${codes.map(c=>`<option class="expansionCode" value="${c}">`).join('')}</select>${ids.map(i=>`<a href="/tw/card-search/detail/${i}/"><img src="https://asia.pokemon-card.com/tw/card-img/tw000${i}.png"></a>`).join('')}<span class="resultTotalPages">/ 共 ${pages} 頁</span>`
const detail=(id,number,name)=>`<html><title>${name} | 訓練家網站</title><img src="https://asia.pokemon-card.com/tw/card-img/tw000${id}.png"><span class="collectorNumber">\n ${number}\n </span></html>`

test('list and card pages are parsed',()=>{
 const l=parseList(list([8124,8125],19,['SV2a','SV3']).replaceAll('option class="expansionCode"','option expansionCode"').replaceAll('<option expansionCode"','<option class="x" expansionCode"'))
 assert.deepEqual(l.ids,[8124,8125]);assert.equal(l.pages,19)
 const d=parseDetail(detail(20128,'001/078','喇叭芽'))
 assert.equal(d.number,'001/078');assert.equal(d.name,'喇叭芽');assert.equal(d.image,'https://asia.pokemon-card.com/tw/card-img/tw00020128.png')
 assert.equal(printedNumber('021/165'),21);assert.equal(printedNumber('SV-P'),null)
})

test('a photo is used only for one card with the same number and name',async()=>{
 const pages={
  'https://asia.pokemon-card.com/tw/card-search/list/?pageNo=1':'<i expansionCode" value="SV2a"></i>',
  'https://asia.pokemon-card.com/tw/card-search/list/?expansionCodes=SV2a&pageNo=1':list([8144,14871,8145,8146,8147,8148]),
  'https://asia.pokemon-card.com/tw/card-search/detail/8144/':detail(8144,'021/165','烈雀'),
  'https://asia.pokemon-card.com/tw/card-search/detail/14871/':detail(14871,'021/165','烈雀'),
  'https://asia.pokemon-card.com/tw/card-search/detail/8145/':detail(8145,'022/165','大嘴雀'),
  'https://asia.pokemon-card.com/tw/card-search/detail/8146/':detail(8146,'023/165','阿柏蛇'),
  'https://asia.pokemon-card.com/tw/card-search/detail/8147/':detail(8147,'024/165','阿柏怪'),
  'https://asia.pokemon-card.com/tw/card-search/detail/8148/':detail(8148,'024/165','皮卡丘')}
 const fetchText=async url=>{if(!(url in pages))throw Error('inatteso '+url);return pages[url]}
 const cards=[
  {id:1,sigla:'SV2A@CHN-T',lingua:'CHN-T',numero:21,nome:'烈雀'},
  {id:2,sigla:'SV2A@CHN-T',lingua:'CHN-T',numero:22,nome:'大嘴雀'},
  {id:3,sigla:'SV2A@CHN-T',lingua:'CHN-T',numero:23,nome:'Ekans'},
  {id:4,sigla:'SV2A@CHN-T',lingua:'CHN-T',numero:24,nome:'阿柏怪'},
  {id:5,sigla:'SV2A@CHN-T',lingua:'CHN-T',numero:99,nome:'x'},
  {id:6,sigla:'XX@CHN-T',lingua:'CHN-T',numero:1,nome:'x'},
  {id:7,sigla:'SV2A@KOR',lingua:'KOR',numero:21,nome:'x'}]
 const {found,stats}=await findAsiaPhotos(cards,{fetchText})
 assert.deepEqual(found.map(f=>[f.card.id,f.url]),[[1,'https://asia.pokemon-card.com/tw/card-img/tw0008144.png'],[2,'https://asia.pokemon-card.com/tw/card-img/tw0008145.png']])
 assert.equal(stats.nameMismatch,1);assert.equal(stats.ambiguous,1);assert.equal(stats.setsOnSite,1);assert.equal(stats.sets,2)
})

test('photos are saved only for cards still without one and without a manual choice',async()=>{
 const rows=[{id:1,sigla:'SV3@CHN-T',lingua:'CHN-T',numero:1,nome:'a',image_status:'missing',manual_overrides:{}},{id:2,sigla:'SV3@CHN-T',lingua:'CHN-T',numero:2,nome:'b',image_status:'placeholder',manual_overrides:{image_url:'m'}}]
 const updates=[]
 const db={from(){const q={f:[],select(){return q},in(k,v){q.f.push(r=>v.includes(r[k]));return q},gt(k,v){q.f.push(r=>r[k]>v);return q},order(){return q},limit(n){return Promise.resolve({data:rows.filter(r=>q.f.every(f=>f(r))).slice(0,n),error:null})},
  update(patch){const u={f:[],eq(k,v){u.f.push(r=>r[k]===v);return u},in(k,v){u.f.push(r=>v.includes(r[k]));return u},select(){const hit=rows.filter(r=>u.f.every(f=>f(r)));for(const r of hit)Object.assign(r,patch);updates.push(...hit.map(r=>r.id));return Promise.resolve({data:hit,error:null})}};return u}};return q}}
 const pages={'https://asia.pokemon-card.com/tw/card-search/list/?pageNo=1':'<i expansionCode" value="SV3"></i>','https://asia.pokemon-card.com/tw/card-search/list/?expansionCodes=SV3&pageNo=1':list([10,11]),'https://asia.pokemon-card.com/tw/card-search/detail/10/':detail(10,'001/108','a'),'https://asia.pokemon-card.com/tw/card-search/detail/11/':detail(11,'002/108','b')}
 const logs=[]
 const result=await runAsiaPhotos({db,fetchText:async u=>pages[u],log:l=>logs.push(l)})
 assert.deepEqual(updates,[1]);assert.equal(rows[0].image_source,'pokemon-asia-official');assert.equal(result.saved,1);assert.match(logs[0],/1 foto aggiunte/)
})
