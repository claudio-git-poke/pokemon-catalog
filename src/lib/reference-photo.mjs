// A reference photo is the photo of the same printing in another language,
// stored with status 'placeholder' and source 'reference:<language>'. It is
// shown with a label and never counted as an exact photo.
export function referenceLanguage(card){
 if(!card||card.image_status!=='placeholder'||!card.image_url)return null
 const m=String(card.image_source||'').match(/^reference:([A-Z-]+)$/)
 return m?m[1]:null
}
