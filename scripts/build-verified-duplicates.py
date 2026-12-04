"""Elenco verificato dei doppioni tra fonti (data/doppioni-verificati.csv.gz).

Uso:
  python3 scripts/build-verified-duplicates.py <aggiorna-akinator.py di ricercaDB> <uscita.csv.gz> [cache-voci.json] [cache-carte.json]

Legge il catalogo dall'API pubblica del sito (voci di ricerca con il modulo
dell'akinator di ricercaDB, carte con la tabella cards). Con le cache, i dati
letti si salvano e la volta dopo non si rileggono.

Una copia si unisce alla carta tenuta solo se hanno la stessa lingua, la
stessa espansione (anche con sigle diverse tra le fonti, tramite
espansioni.json di ricercaDB), lo stesso numero, lo stesso Pokémon (o lo
stesso nome per allenatori ed energie), e se nel gruppo:
- ci sono almeno due fonti e al più una carta per fonte;
- i totali, quando noti, coincidono, e anche il numero letto dall'identificativo della fonte;
- nessun nome o indirizzo della foto ha segni di variante (Winner, Jumbo, timbro, prerelease...);
- la forma del nome è la stessa (ex, Mega, V, VMAX, δ, Shining, Radiant...);
- non ci sono carte storiche senza fonte né foto caricate a mano;
- la carta tenuta ha la foto, o la copia non l'ha (gli spostamenti di foto si controllano a parte).
Si tiene la carta della fonte preferita (TCGdex, poi Card Atlas, siti ufficiali asiatici, Pokumon, PkmnCards, Limitless).
db/catalog-merge-verified.sql ricontrolla ogni coppia sulle righe vive prima di unirla.
"""
import csv, collections, gzip, importlib.util, io, json, re, sys, time, unicodedata, urllib.parse, urllib.request
from pathlib import Path

CARDS_API = "https://pokemon-catalog-zeta.vercel.app/api/catalog-db/rest/v1/cards"
ORDER = ["tcgdex", "atlas", "asia-official", "pokumon", "pkmncards", "limitless", "bulbapedia", "legacy"]
VARIANT = re.compile(r"(?<![a-z])(jumbo|oversize|winner|stamp|stamped|staff|pre-?release|holofoil|reverse|1st|first-?edition|shadowless|error|misprint|league|championship|worlds|cosmos|cracked-?ice|no-?symbol|no-?rarity|sealed|gold|silver|bronze|finalist|participant|top-?\d+|prize|pack-?fresh)(?![a-z])", re.I)
FORMS = ("ex", "gx", "v", "vmax", "vstar", "break", r"lv\.?\s?x", "legend", "prime", "radiant", "star", "δ", "delta", "☆", "◇", "shining", "dark", "light", "tag team")
FORMS_JA = (("わるい", "dark"), ("やさしい", "light"), ("ひかる", "shining"), ("かがやく", "radiant"), ("レジェンド", "legend"))


def read_cards():
    out, after = [], 0
    while True:
        q = urllib.parse.urlencode({"select": "id,sigla,lingua,numero,variante,nome,image_status,image_source,image_url,source_uid",
                                    "order": "id.asc", "limit": "1000", "id": "gt." + str(after)})
        for attempt in range(6):
            try:
                req = urllib.request.Request(CARDS_API + "?" + q, headers={"apikey": "catalog-public", "User-Agent": "pokemon-catalog-doppioni/1.0"})
                with urllib.request.urlopen(req, timeout=90) as r:
                    page = json.loads(r.read())
                break
            except Exception:
                if attempt == 5:
                    raise
                time.sleep(5 * (attempt + 1))
        out += page
        if len(page) < 1000:
            return out
        after = page[-1]["id"]


def source_of(c):
    return (c["source_uid"] or "legacy").split(":")[0]


def name_key(s):
    return re.sub(r"[^\w]", "", unicodedata.normalize("NFKC", str(s or "")).lower())


def number_key(s):
    s = unicodedata.normalize("NFKC", str(s or "")).upper().replace(" ", "")
    return re.sub(r"(?<![0-9])0+(?=\d)", "", s)


def uid_number(c):
    """Numero leggibile dall'identificativo della fonte (Card Atlas usa codici interni: escluso)."""
    u, s = c["source_uid"] or "", source_of(c)
    if s == "tcgdex":
        return u.rsplit("-", 1)[-1]
    if s == "limitless":
        return u.rsplit(":", 1)[-1]
    if s == "pkmncards":
        return u.rsplit(":", 1)[-1].removesuffix(".json")
    return None


def marks(c):
    return {m.group(1).lower() for m in VARIANT.finditer(re.sub(r"\([^)]*\)", " ", str(c["nome"] or "")))}


def url_marks(c):
    u = (c["image_url"] or "").rsplit("/", 1)[-1].lower()
    return {m.group(1).lower().replace("-", "") for m in VARIANT.finditer(u)} - {"gold", "silver"}


def forms(name):
    n = re.sub(r"\([^)]*\)", " ", unicodedata.normalize("NFKC", str(name or "")).lower())
    t = set()
    if re.search(r"(^|[^a-z])mega(?![a-z])|^m\s|^m(?=[゠-ヿ])|メガ", n):
        t.add("mega")
    for f in FORMS:
        if re.search(r"(?<![a-z])" + f + r"(?![a-z])", n):
            t.add({"delta": "δ", "☆": "star"}.get(f, f))
    for f, tag in FORMS_JA:
        if f in n:
            t.add(tag)
    return frozenset(t)


def main(akinator_path, out, entries_cache=None, cards_cache=None):
    spec = importlib.util.spec_from_file_location("akinator", akinator_path)
    a = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(a)
    if entries_cache and Path(entries_cache).exists():
        saved = json.loads(Path(entries_cache).read_text(encoding="utf-8"))
        cache = {int(k): {**v, "tags": set(v["tags"])} for k, v in saved["cards"].items()}
    else:
        cache, rows = a.read_catalog()
        if entries_cache:
            Path(entries_cache).write_text(json.dumps({"rows": rows, "cards": {k: {**v, "tags": sorted(v["tags"])} for k, v in cache.items()}}), encoding="utf-8")
    if cards_cache and Path(cards_cache).exists():
        cards = json.loads(Path(cards_cache).read_text(encoding="utf-8"))
    else:
        cards = read_cards()
        if cards_cache:
            Path(cards_cache).write_text(json.dumps(cards, ensure_ascii=False), encoding="utf-8")
    if len(cards) < 100000 or len(cache) < 100000:
        raise SystemExit(f"Solo {len(cards)} carte e {len(cache)} voci lette: catalogo incompleto, elenco non aggiornato.")
    rows = {c["id"]: c for c in cards}
    canon = {}
    for x in json.loads((a.ROOT / "espansioni.json").read_text(encoding="utf-8")):
        for code in (x.get("codes") or [x["code"]]) + ([x["abbr"]] if x.get("abbr") else []):
            canon.setdefault(code.upper(), x["code"])

    buckets, info = collections.defaultdict(list), {}
    for cid, raw in cache.items():
        if cid not in rows:
            continue
        s = a.summarize(raw)
        if not s["num"]:
            continue
        where = canon.get(s["set"].upper(), s["set"].upper())
        ident = ("sp", s["sp"]) if s["sp"] else ("name", name_key(re.sub(r"[-\s]", "", s["name"])))
        info[cid] = s
        buckets[(s["lang"], where, number_key(s["num"]), ident)].append(cid)

    why, pairs, groups = collections.Counter(), [], 0
    for ids in buckets.values():
        members = [rows[i] for i in ids]
        srcs = [source_of(c) for c in members]
        if len(set(srcs)) < 2:
            continue
        if len(srcs) != len(set(srcs)):
            why["una fonte ha più carte con quel numero"] += 1; continue
        if len({number_key(info[i]["den"]) for i in ids if info[i]["den"]}) > 1:
            why["totali diversi"] += 1; continue
        if len({number_key(uid_number(c)) for c in members if uid_number(c)}) > 1:
            why["numero diverso nella fonte"] += 1; continue
        if len({frozenset(marks(c)) for c in members}) > 1:
            why["variante nel nome"] += 1; continue
        if any(url_marks(c) for c in members):
            why["variante nella foto"] += 1; continue
        if len({forms(c["nome"]) for c in members}) > 1:
            why["forma del nome diversa"] += 1; continue
        if any(source_of(c) == "legacy" or c["image_status"] in ("manual", "uploaded") for c in members):
            why["carta storica o foto caricata a mano"] += 1; continue
        members.sort(key=lambda c: (ORDER.index(source_of(c)) if source_of(c) in ORDER else 99, c["id"]))
        keep, rest = members[0], members[1:]
        if keep["image_status"] != "found" and any(c["image_status"] == "found" for c in rest):
            why["foto da spostare (rimandato)"] += 1; continue
        groups += 1
        pairs += [(c["id"], keep["id"], c["source_uid"], keep["source_uid"]) for c in rest]
    pairs.sort()
    buf = io.StringIO()
    w = csv.writer(buf, lineterminator="\n")
    w.writerow(["dup", "keep", "dup_uid", "keep_uid"])
    w.writerows(pairs)
    # mtime=0 e nessun nome nell'intestazione: lo stesso elenco dà lo stesso file
    Path(out).write_bytes(gzip.compress(buf.getvalue().encode(), compresslevel=9, mtime=0))
    print(f"{groups} gruppi, {len(pairs)} copie da unire -> {out}")
    print("gruppi esclusi:", dict(why.most_common()))


if __name__ == "__main__":
    if len(sys.argv) < 3:
        raise SystemExit(__doc__)
    main(*sys.argv[1:5])
