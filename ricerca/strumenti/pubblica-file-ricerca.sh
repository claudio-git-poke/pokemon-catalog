#!/usr/bin/env bash
# Prepara i file di ricerca dal PostgreSQL temporaneo (PostgREST locale) e li pubblica nella
# release "ricerca-dati" di questo repository. Bindex e ricercaDB li scaricano da lì.
# Serve: NEXT_PUBLIC_SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY del PostgREST locale, GH_TOKEN.
set -euo pipefail
OUT=file-ricerca
rm -rf "$OUT" ricerca-dati.tar.gz
RICERCA_API="$NEXT_PUBLIC_SUPABASE_URL/rest/v1" RICERCA_KEY="$SUPABASE_SERVICE_ROLE_KEY" \
  python3 -I ricerca/strumenti/prepara-ricerca.py "$OUT"
tar -czf ricerca-dati.tar.gz -C "$OUT" .
ls -l ricerca-dati.tar.gz
if ! gh release view ricerca-dati >/dev/null 2>&1; then
  gh release create ricerca-dati --title "Dati di ricerca per Bindex" --latest=false \
    --notes "File di ricerca preparati dal catalogo (indice akinator, dettagli per espansione, simboli). Si aggiornano da soli: non modificare a mano."
fi
gh release upload ricerca-dati ricerca-dati.tar.gz "$OUT/versione.json" --clobber
echo "File di ricerca pubblicati."
