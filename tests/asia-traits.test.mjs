import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {parseAsiaCard} from '../scripts/asia-traits.mjs'
const page=name=>readFileSync(new URL(`./fixtures/${name}.html`,import.meta.url),'utf8')
test('official Asian pages give stage, type, HP, regulation and illustrator in Indonesian and Thai',()=>{
 assert.deepEqual(parseAsiaCard(page('asia-id-5998')),['card-type:pokemon','stage:stage-1','hp:120','type:darkness','regulation:f','illustrator:uta'])
 assert.deepEqual(parseAsiaCard(page('asia-th-12178')),['card-type:pokemon','stage:stage-1','hp:200','type:metal','regulation:i','illustrator:anesaki-dynamic'])
 assert.deepEqual(parseAsiaCard(page('asia-th-12206')),['card-type:supporter','regulation:i','illustrator:iori-suzuki'])
 assert.deepEqual(parseAsiaCard('<span class="evolveMarker"> พื้นฐาน </span>'),['card-type:pokemon','stage:basic'])
 assert.deepEqual(parseAsiaCard('<h3 class="commonHeader">การ์ดไอเท็ม</h3>'),['card-type:item'])
})
