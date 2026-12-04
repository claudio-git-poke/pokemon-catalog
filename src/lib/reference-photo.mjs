
// A reference photo is the photo of the same printing in another language,
// stored with status 'placeholder' and source 'reference:<language>'.
// Decision of 4 December 2026: a card shows only a photo in its own language;
// without one it shows the card back placeholder. No reference photo is made
// any more, and the worker takes away the existing ones (an English photo on
// an English card becomes an exact photo). This replaces the labelled
// references allowed on 2 December.
// INT (English cards from TCGdex) and EN (English cards from other sources)
// are the same language.
const LANGUAGE_GROUP=new Map([['INT','EN']])
const group=lang=>LANGUAGE_GROUP.get(lang)||lang
export const sameLanguage=(a,b)=>Boolean(a&&b&&a!=='und'&&b!=='und'&&group(a)===group(b))
export const referenceAllowed=()=>false
export function referenceLanguage(card){
 if(!card||card.image_status!=='placeholder'||!card.image_url)return null
 const m=String(card.image_source||'').match(/^reference:([A-Z-]+)$/)
 return m?m[1]:null
}
