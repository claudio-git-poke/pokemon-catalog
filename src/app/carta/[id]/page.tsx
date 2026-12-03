'use client'

import {referenceLanguage} from '@/lib/reference-photo.mjs'
import {PLACEHOLDER_IMAGE} from '@/lib/card-placeholder.mjs'
import { useEffect, useState } from 'react'
import { useParams } from 'next/navigation'
import { supabase, Card } from '@/lib/supabase'
import Link from 'next/link'
import PrintingTraits from '@/components/printing-traits'
import CardPackagings from '@/components/card-packagings'
import SetSheetPanel from '@/components/set-sheet-panel'
import {MANUAL_CARD_FIELDS, protectionExpectedValues, type ManualCardField} from '@/lib/manual-fields'

export default function CardDetailPage() {
  const params = useParams()
  const idParam = params?.id
  const id = typeof idParam === 'string' ? Number(idParam) : Array.isArray(idParam) ? Number(idParam[0]) : NaN

  const [card, setCard] = useState<Card | null>(null)
  const [loading, setLoading] = useState(true)
  const [imageBroken, setImageBroken] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [searching, setSearching] = useState(false)
  const [imageUrl, setImageUrl] = useState('')
  useEffect(() => { setImageBroken(false) }, [imageUrl])
  const [status, setStatus] = useState('missing')
  const [notes, setNotes] = useState('')
  const [dirtyFields, setDirtyFields] = useState<string[]>([])
  const [fieldsToProtect, setFieldsToProtect] = useState<ManualCardField[]>([])
  const [protecting, setProtecting] = useState(false)
  function markDirty(...fields: string[]) { setDirtyFields(previous => [...new Set([...previous, ...fields])]) }
  const [message, setMessage] = useState('')
  const [alternatives,setAlternatives] = useState<{url:string;label:string}[]>([])
  const [logs, setLogs] = useState<string[]>([])

  function addLog(msg: string) {
    const line = `[${new Date().toLocaleTimeString()}] ${msg}`
    console.log(line)
    setLogs(prev => [line, ...prev].slice(0, 30))
  }

  useEffect(() => {
    console.log('[CardDetail] params:', params, 'parsed id:', id)
    if (!id || isNaN(id)) {
      setError('ID non valido')
      setLoading(false)
      return
    }
    loadCard()
  }, [id])

  async function loadCard() {
    setLoading(true)
    setError(null)
    addLog(`Caricamento carta id=${id}...`)
    try {
      const { data, error: err } = await supabase
        .from('cards')
        .select('*')
        .eq('id', id)
        .single()

      if (err) {
        addLog(`Errore Supabase: ${err.message}`)
        setError(err.message)
        setCard(null)
      } else if (!data) {
        addLog('Carta non trovata nel database')
        setError('Carta non trovata')
        setCard(null)
      } else {
        addLog(`Carta caricata: ${data.nome}`)
        setCard(data)
        setImageUrl(data.image_url || '')
        setStatus(data.image_status)
        setNotes(data.notes || '')
        setDirtyFields([])
        setFieldsToProtect([])
      }
    } catch (e: any) {
      addLog(`Exception: ${e.message}`)
      setError(e.message)
    }
    setLoading(false)
  }

  async function save() {
    if (!dirtyFields.length) { setMessage('Nessuna modifica da salvare.'); return }
    setSaving(true)
    setMessage('')
    addLog('Salvataggio...')
    const patch: Record<string, unknown> = {}
    if (dirtyFields.includes('photo')) Object.assign(patch, {
      image_url: imageUrl || null,
      image_status: status,
      image_source: status === 'manual' ? 'manual' : card?.image_source || null
    })
    if (dirtyFields.includes('notes')) patch.notes = notes || null
    const { error: err } = await supabase
      .from('cards')
      .update({
        ...patch,
        manual_overrides: {
          ...card?.manual_overrides,
          ...patch
        }
      })
      .eq('id', id)

    if (err) {
      setMessage('Errore: ' + err.message)
      addLog('Errore salvataggio: ' + err.message)
    } else {
      setMessage('Modifiche salvate e protette dagli aggiornamenti automatici.')
      addLog('Salvato OK')
      await loadCard()
    }
    setSaving(false)
  }

  async function protectExistingFields() {
    if (!card || !fieldsToProtect.length) return
    if (dirtyFields.length) { setMessage('Salva prima le modifiche del modulo.'); return }
    setProtecting(true)
    setMessage('')
    try {
      const {error: err} = await supabase.rpc('catalog_protect_card_fields', {
        target_card_id: card.id,
        field_names: fieldsToProtect,
        expected_values: protectionExpectedValues(card,fieldsToProtect)
      })
      if (err) throw err
      setMessage('Valori attuali protetti. Gli aggiornamenti automatici li manterranno.')
      await loadCard()
    } catch (err: any) {
      setMessage('Errore: ' + (err.message || 'Protezione non riuscita'))
    } finally { setProtecting(false) }
  }

  async function autoSearch() {
    setSearching(true)
    setMessage('Ricerca in corso...')
    addLog('Avvio ricerca automatica...')
    try {
      const res = await fetch('/api/search-image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cardId: id })
      })
      addLog(`API status: ${res.status}`)
      const data = await res.json()
      addLog(`API response: ${JSON.stringify(data).slice(0, 200)}`)

      if (!res.ok || !data.success) throw new Error(data.error || `HTTP ${res.status}`)
      if (data.skipped) {
        setMessage(data.message || 'Scelta manuale mantenuta.')
        await loadCard()
        setSearching(false)
        return
      }
      setAlternatives(data.alternatives || [])
      data.logs?.forEach((line: string) => addLog(line))

      if (data.found && data.url) {
        setImageUrl(data.url)
        setStatus('found')
        setMessage(`Trovata! Fonte: ${data.source}`)
        addLog(`Trovata via ${data.source}: ${data.url}`)
      } else {
        setStatus('placeholder')
        setNotes(data.message || 'Nessuna immagine trovata')
        setMessage(data.message || 'Nessuna foto trovata → placeholder')
        addLog('Nessuna foto trovata')
      }
      await loadCard()
    } catch (err: any) {
      setMessage('Errore durante la ricerca: ' + err.message)
      addLog('Exception ricerca: ' + err.message)
    }
    setSearching(false)
  }

  function setPlaceholder() {
    markDirty('photo', 'notes')
    setImageUrl('')
    setStatus('placeholder')
    setNotes(notes || 'Segnata come placeholder - da sostituire manualmente')
    addLog('Impostato placeholder')
  }

  if (loading) {
    return (
      <div className="py-20 text-center">
        <p>Caricamento carta #{id}...</p>
      </div>
    )
  }

  if (error || !card) {
    return (
      <div className="py-20 text-center space-y-4">
        <p className="text-red-600 font-medium">{error || 'Carta non trovata'}</p>
        <p className="text-sm text-gray-500">ID richiesto: {String(idParam)} → parsed: {id}</p>
        <Link href="/carte" className="text-red-600 underline">← Torna all&apos;elenco</Link>
        <div className="mt-6 text-left max-w-lg mx-auto bg-gray-100 p-4 rounded text-xs font-mono">
          {logs.map((l, i) => <div key={i}>{l}</div>)}
        </div>
      </div>
    )
  }

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <Link href="/carte" className="text-sm text-red-600 hover:underline">← Torna all&apos;elenco</Link>

      <div className="bg-white rounded-xl shadow p-6 space-y-4">
        <h1 className="text-2xl font-bold">{card.nome}</h1>
        <div className="grid grid-cols-2 gap-4 text-sm">
          <div><span className="text-gray-500">File:</span> <span className="font-mono">{card.file_name}</span></div>
          <div><span className="text-gray-500">Codice:</span> {card.codice || '—'}</div>
          <div><span className="text-gray-500">Sigla del set:</span> {card.sigla}</div>
          <div><span className="text-gray-500">Lingua:</span> {card.lingua}</div>
          <div><span className="text-gray-500">Numero:</span> {card.numero}</div>
          <div><span className="text-gray-500">Variante:</span> {card.variante}</div>
        </div>
        {card.link_cardmarket && (
          <a href={card.link_cardmarket} target="_blank" rel="noopener noreferrer" className="inline-block text-sm text-blue-600 hover:underline">
            Apri su Cardmarket →
          </a>
        )}
      </div>

      <SetSheetPanel code={card.sigla}/>
      <PrintingTraits cardId={card.id}/>
      <CardPackagings cardId={card.id}/>
      <section className="bg-white rounded-xl shadow p-6 space-y-3">
        <h2 className="font-semibold">Correzioni manuali</h2>
        <p className="text-sm">Puoi proteggere anche dati già presenti, senza riscriverli. Seleziona solo i valori che hai controllato: gli altri continueranno ad aggiornarsi.</p>
        <p className="text-sm">Una scelta sulla foto protegge insieme immagine, stato e fonte. I valori protetti cambiano solo quando fai una nuova correzione manuale.</p>
        {message && <p role="status" className="text-sm p-3 rounded-lg border">{message}</p>}
        <details>
          <summary className="cursor-pointer font-medium">Controlla e proteggi i valori attuali</summary>
          <div className="mt-3 space-y-2">
            {MANUAL_CARD_FIELDS.map(([field,label]) => {
              const locked = Object.hasOwn(card.manual_overrides || {},field)
              const value = card[field]
              return <label key={field} className="flex items-start gap-3 rounded-lg border p-3">
                <input type="checkbox" className="mt-1" checked={locked || fieldsToProtect.includes(field)} disabled={locked || protecting || saving || searching}
                  onChange={e => setFieldsToProtect(previous => e.target.checked ? [...previous,field] : previous.filter(f => f !== field))}/>
                <span className="min-w-0 text-sm"><strong>{label}</strong>{locked && <span className="ml-2">· Protetto</span>}<span className="block break-all">{value === null || value === undefined || value === '' ? 'Vuoto' : String(value)}</span></span>
              </label>
            })}
            <button onClick={protectExistingFields} disabled={!fieldsToProtect.length || protecting || saving || searching || !!dirtyFields.length}
              className="bg-purple-600 text-white px-5 py-2.5 rounded-lg disabled:opacity-50">{protecting ? 'Protezione in corso...' : 'Proteggi i campi selezionati'}</button>
            <button onClick={loadCard} disabled={protecting || saving || searching || !!dirtyFields.length}
              className="ml-2 border px-4 py-2.5 rounded-lg disabled:opacity-50">Ricarica i valori</button>
            {!!dirtyFields.length && <p className="text-sm">Salva prima le modifiche del modulo.</p>}
          </div>
        </details>
      </section>
      <div className="bg-white rounded-xl shadow p-6">
        <h2 className="font-semibold mb-3">Anteprima foto</h2>
        <p className="text-sm mb-3">Le modifiche che salvi qui hanno priorità sugli aggiornamenti automatici, anche quando lasci un campo vuoto.</p>
        {!!Object.keys(card.manual_overrides || {}).length && <p className="text-sm mb-3">Questa carta contiene correzioni manuali protette dagli aggiornamenti delle fonti.</p>}
        {imageUrl && !imageBroken ? (
          <>
          <img src={imageUrl} alt={card.nome} className="max-w-[300px] border rounded-lg shadow"
            onError={() => { addLog('Errore caricamento immagine'); setImageBroken(true) }} />
          {referenceLanguage({image_status:status,image_url:imageUrl,image_source:card.image_source}) && <p className="reference-note"><strong>Foto di riferimento</strong>: è la stessa stampa nell’edizione {referenceLanguage({image_status:status,image_url:imageUrl,image_source:card.image_source})}, non la foto esatta di questa carta. Verrà sostituita quando si trova quella nella lingua giusta.</p>}
          </>
        ) : (
          <>
          <img src={PLACEHOLDER_IMAGE} alt="Segnaposto: dorso generico delle carte Pokémon" className="max-w-[220px] border rounded-lg shadow placeholder-photo" />
          <p className="reference-note"><strong>Immagine segnaposto</strong>: è il dorso generico delle carte, non questa carta. {imageBroken ? 'La foto salvata non si carica: va' : 'Va'} sostituita con l’immagine effettiva.</p>
          </>
        )}
      </div>

      {card.notes && <div className="bg-yellow-50 p-4 rounded-xl text-sm"><strong>Stato della ricerca</strong><p className="mt-2">{card.notes}</p>{card.image_next_attempt_at && <p className="mt-2">Prossimo tentativo: {new Date(card.image_next_attempt_at).toLocaleString('it-IT')}</p>}</div>}
      {alternatives.length > 0 && <section className="bg-white rounded-xl shadow p-6 space-y-4"><h2 className="font-semibold">Confronta le varianti</h2><p className="text-sm text-gray-500">Queste sono alternative della stessa carta: confronta bordo e timbri con la variante che vuoi catalogare. La selezione prepara il modulo; premi Salva modifiche per confermare.</p><div className="grid grid-cols-2 gap-4">{alternatives.map(option=><div key={option.url} className="space-y-3"><a href={option.url} target="_blank" rel="noreferrer"><img src={option.url} alt={option.label} className="w-full rounded-lg" loading="lazy"/></a><p className="text-xs">{option.label}</p><button className="border rounded-lg px-3 py-2 text-sm" onClick={()=>{markDirty('photo','notes');setImageUrl(option.url);setStatus('manual');setNotes(`Variante selezionata manualmente: ${option.label}`);setMessage('Selezione pronta: salva le modifiche per confermare.')}}>Usa questa variante</button></div>)}</div></section>}
      <div className="bg-white rounded-xl shadow p-6 space-y-4">
        <h2 className="font-semibold">Gestione foto</h2>
        <div className="flex flex-wrap gap-3">
          <button onClick={autoSearch} disabled={searching}
            className="bg-purple-600 text-white px-5 py-2.5 rounded-lg hover:bg-purple-700 disabled:opacity-50 font-medium">
            {searching ? 'Ricerca in corso...' : '🔍 Cerca automaticamente'}
          </button>
          <button onClick={setPlaceholder} className="bg-yellow-500 text-white px-5 py-2.5 rounded-lg hover:bg-yellow-600">
            Segna come Placeholder
          </button>
        </div>

        <div>
          <label className="block text-sm font-medium mb-1">URL della foto</label>
          <input type="url" className="w-full border rounded-lg px-3 py-2" placeholder="Incolla qui l'URL dell'immagine..."
            value={imageUrl} onChange={e => { markDirty('photo'); setImageUrl(e.target.value); if (e.target.value) setStatus('manual') }} />
        </div>

        <div>
          <label className="block text-sm font-medium mb-1">Stato</label>
          <select className="border rounded-lg px-3 py-2" value={status} onChange={e => {markDirty('photo'); setStatus(e.target.value)}}>
            <option value="missing">Senza foto</option>
            <option value="placeholder">Placeholder</option>
            <option value="found">Trovata (automatica)</option>
            <option value="manual">Inserita manualmente</option>
          </select>
        </div>

        <div>
          <label className="block text-sm font-medium mb-1">Note</label>
          <textarea className="w-full border rounded-lg px-3 py-2" rows={3} value={notes}
            onChange={e => {markDirty('notes'); setNotes(e.target.value)}} placeholder="Note..." />
        </div>

        <button onClick={save} disabled={saving}
          className="bg-red-600 text-white px-5 py-2.5 rounded-lg hover:bg-red-700 disabled:opacity-50">
          {saving ? 'Salvataggio...' : 'Salva modifiche'}
        </button>

        {message && (
          <p className={`text-sm p-3 rounded-lg ${message.includes('Errore') || message.includes('Nessuna') ? 'bg-yellow-50 text-yellow-800' : 'bg-green-50 text-green-800'}`}>
            {message}
          </p>
        )}
      </div>

      {/* Log verboso per debug (F12) */}
      <div className="bg-gray-900 text-green-400 rounded-xl p-4 text-xs font-mono max-h-60 overflow-y-auto">
        <div className="text-gray-400 mb-2">Console log (ultimi eventi)</div>
        {logs.length === 0 && <div className="text-gray-600">Nessun log ancora</div>}
        {logs.map((l, i) => <div key={i}>{l}</div>)}
      </div>
    </div>
  )
}
