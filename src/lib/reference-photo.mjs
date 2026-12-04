// A reference photo is the photo of the same printing in another language,
// stored with status 'placeholder' and source 'reference:<language>'. It is
// shown with a label and never counted as an exact photo.
// Reference languages the owner refused: simplified Chinese cards never show a
// Japanese photo (decision of 2 December 2026); they keep the card back until
// a free source of Chinese photos exists.
export const REFUSED_REFERENCES={CHN:['JP']}
export const referenceAllowed=(cardLanguage,photoLanguage)=>!(REFUSED_REFERENCES[cardLanguage]||[]).includes(photoLanguage)
export function referenceLanguage(card){
 if(!card||card.image_status!=='placeholder'||!card.image_url)return null
 const m=String(card.image_source||'').match(/^reference:([A-Z-]+)$/)
 return m?m[1]:null
}
