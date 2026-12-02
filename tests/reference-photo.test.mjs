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
