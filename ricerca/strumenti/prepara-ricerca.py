#!/usr/bin/env python3
"""File di ricerca per Bindex e ricercaDB, preparati dal giro del catalogo (fase 1, 16/12/2026).

Copia di strumenti/aggiorna-akinator.py di ricercaDB, che legge dal PostgreSQL temporaneo del
worker (PostgREST locale) invece che da Turso: nessuna lettura in più su Turso.
Scrive nella cartella di uscita:
  akinator.bin.gz        indice di tutte le carte (formato AKN2, come prima)
  dettagli/<set>.json    per ogni espansione dell'indice (numero nel dizionario "set"), le voci del
                         catalogo delle sue carte: foto, link Cardmarket, rarità, terna Bindex...
                         La pagina scarica solo i pezzi delle carte che mostra.
  simboli-catalogo.json  simboli dell'archivio catalog_visual_assets usati dai menu
  bindex-copia.json      (dal 16/12, fase 5) le tabelle pubblicate per Bindex (set_espansioni e
                         set_carte del contratto bindex-v1): Bindex le confronta e le copia senza
                         leggere da Turso
  versione.json          data e conteggi
Variabili: RICERCA_API (base REST, es. http://127.0.0.1:54321/rest/v1), RICERCA_KEY.

Testo originale:

Legge tutte le voci di ricerca dall'API pubblica del catalogo, in sola lettura, a pagine
di 1000 per chiave: circa un milione di letture su Turso. Scrive una riga per carta con
lingua, espansione, numero, specie, tipo, stadio, sigla, PS, rarità, olografia,
regolamento, illustratore e simboli speciali. I valori arrivano in molte lingue
(acqua, wasser, eau...) e qui diventano uno solo.

Diventano una sola voce, con l'elenco delle carte, le carte con lo stesso nome, lingua,
numero e totale (la stessa stampa arrivata da due fonti, POP7 e P7, o le varianti normale
e olografica) e quelle della stessa espansione, lingua, numero e specie arrivate da fonti
diverse anche se il nome è scritto diversamente (Pikachu V-UNION e ピカチュウV-UNION); le
varianti di una stessa fonte (prima edizione, reverse...) restano distinte. Le sigle delle
espansioni si uniscono con espansioni.json.

Il file è binario e compresso: un'intestazione JSON (dizionari e posizione delle colonne)
seguita dalle colonne come array di interi, pronti per il browser senza conversioni.

Uso: python3 strumenti/aggiorna-akinator.py [file di uscita, predefinito akinator.bin.gz] [cache.json]
(con la cache, la seconda volta non rilegge il catalogo)
"""
import array, gzip, json, re, struct, sys, time, unicodedata, urllib.request, urllib.parse
from pathlib import Path

import os
BASE = os.environ.get("RICERCA_API", "https://pokemon-catalog-zeta.vercel.app/api/catalog-db/rest/v1").rstrip("/")
API = BASE + "/catalog_search_entries"
KEY = os.environ.get("RICERCA_KEY", "catalog-public")
HEADERS = {"apikey": KEY, "Authorization": "Bearer " + KEY, "User-Agent": "bindex-ricerca/1.0"}
ROOT = Path(__file__).resolve().parent.parent
SPECIES = json.loads((ROOT / "specie.json").read_text(encoding="utf-8"))


def fold(s):
    s = unicodedata.normalize("NFKC", str(s or "")).lower()
    # come il catalogo: via solo gli accenti latini (U+0300-036F), non i segni dei kana
    s = "".join(c for c in unicodedata.normalize("NFD", s) if not "\u0300" <= c <= "\u036f")
    return unicodedata.normalize("NFC", s)


CJK = re.compile(r"[぀-ヿ㐀-鿿가-힯ー・]+")
WORD = re.compile(r"[^\w'.-]+")


def species_of(name):
    """Come speciesOf del catalogo: la specie nominata, in qualunque lingua (0 = nessuna)."""
    f = fold(name)
    found = []
    words = [w for w in WORD.split(f) if w]
    for i in range(len(words)):
        hit = False
        for n in (3, 2, 1):
            part = words[i:i + n]
            if len(part) == n and " ".join(part) in SPECIES:
                found.append(SPECIES[" ".join(part)])
                hit = True
                break
        if not hit and "-" in words[i]:
            found += [SPECIES[p] for p in words[i].split("-") if p in SPECIES]
    for run in CJK.findall(f):
        i = 0
        while i < len(run):
            hit = 0
            for n in range(min(8, len(run) - i), 1, -1):
                if run[i:i + n] in SPECIES:
                    found.append(SPECIES[run[i:i + n]])
                    hit = n
                    break
            i += hit or 1
    return found[0] if found else 0


def table(groups):
    return {v: k for k, vals in groups.items() for v in vals}


TYPE = table({
    "grass": ["grass", "planta", "pflanze", "plante", "erba"],
    "fire": ["fire", "feuer", "fuoco", "fuego", "fogo", "feu"],
    "water": ["water", "agua", "wasser", "eau", "acqua"],
    "lightning": ["lightning", "elektro", "electrique", "rayo", "eletrico", "lampo", "electrico"],
    "psychic": ["psychic", "psiquico", "psycho", "psy", "psico"],
    "fighting": ["fighting", "kampf", "combat", "lotta", "lucha", "lutador"],
    "darkness": ["darkness", "unlicht", "sombrio", "oscurita", "oscura", "obscurite", "oscuridad"],
    "metal": ["metal", "metall", "metalica", "metallo", "metalico", "acier"],
    "dragon": ["dragon", "drache", "drago", "dragao"],
    "fairy": ["fairy", "fee", "folletto", "hada", "fada"],
    "colorless": ["colorless", "incolore", "farblos", "incolora", "incolor"]})
TYPES = ["", "grass", "fire", "water", "lightning", "psychic", "fighting", "darkness", "metal", "dragon", "fairy", "colorless"]

STAGE = table({
    "basic": ["basic", "base", "basico", "basis", "baby"],
    "stage1": ["stage-1", "stage1", "rang-1", "fase-1", "estagio-1", "niveau-1", "livello-1"],
    "stage2": ["stage-2", "stage2", "rang-2", "fase-2", "estagio-2", "niveau-2", "livello-2"],
    "vmax": ["vmax"], "vstar": ["vstar", "v-astro"], "mega": ["mega"], "break": ["break"],
    "levelup": ["level-up", "niveau-sup"], "vunion": ["v-union", "v-unione"],
    "restored": ["restored", "ricreato", "recreado", "restaure"]})
STAGES = ["", "basic", "stage1", "stage2", "vmax", "vstar", "mega", "break", "levelup", "vunion", "restored"]

RARITY = table({
    "circle": ["common", "c", "commune", "haufig", "comun", "comum", "comune"],
    "diamond": ["uncommon", "u", "peu-commune", "ungewohnlich", "non-comune", "incomum", "poco-comun", "infrecuente"],
    "star": ["rare", "r", "rara", "selten", "holo-rare", "rare-holo", "rara-holo", "holo-rara", "olografica-rara",
             "holografisch-selten", "selten-holografisch", "holo-rare-v", "holo-rare-vmax", "holo-rare-vstar", "rara-holo-v",
             "holo-rara-v", "olografica-rara-v", "holografisch-selten-v", "rara-holo-vmax", "holo-rara-vmax",
             "olografica-rara-vmax", "holo-rara-vstar", "rara-holo-vstar", "rare-holo-lv-x", "rare-prime", "rare-r"],
    "star2": ["double-rare", "rr", "rara-doble", "rara-doppia", "rara-dupla", "doppelselten", "rare-rr", "double-rara"],
    "gold1": ["illustration-rare", "ar", "ilustracao-rara", "selten-illustration", "rara-illustrazione",
              "rara-ilustracion", "rare-ar"],
    "gold2": ["special-illustration-rare", "sar", "rara-illustrazione-speciale", "selten-besondere-illustration",
              "illustration-speciale-rare", "rara-ilustracion-especial", "ilustracao-rara-especial", "rare-sar"],
    "gold3": ["hyper-rare", "ur", "hr", "rara-hiper", "hiper-rara", "rare-hr", "rare-ur"],
    "shiny": ["shiny-rare", "shiny-rara", "shiny-ultra-rare"],
    "promo": ["promo"],
    "none": ["none", "keine", "sans-rarete", "nessuna", "ninguno", "nenhuma"]})
RARITIES = ["", "circle", "diamond", "star", "star2", "silver", "gold1", "gold2", "gold3", "shiny", "promo", "none"]
# "Ultra rara" è ★★ argento solo da Scarlatto e Violetto (regolamento G in poi).
SILVER = {"ultra-rare", "ultra-rara", "ultra-selten", "ultrarara", "sr"}
PROMO_SET = re.compile(r"(^|[-_])P\d*$|PROMO|^[A-Z]+P$")
# Prima di Scarlatto e Violetto ultra rare, rare segrete, Trainer Gallery e "magnifiche"
# hanno stampata la stella nera, come le rare.
STAR_BEFORE_SV = {"ultra-rare", "ultra-rara", "ultra-selten", "ultrarara", "secret-rare", "versteckt-selten",
                  "segreto-rara", "rara-secreta", "rare-secreta", "character-holo-rare", "character-super-rare",
                  "amazing-rare", "magnifique-rare"}

CATS = ["", "none", "ex", "gx", "v", "vmax", "vstar", "tagteam", "break", "prism", "acespec", "radiant", "lvx",
        "legend", "goldstar", "prime", "mega"]
CAT_TAG = table({"ex": ["ex"], "gx": ["gx"], "v": ["v"], "vmax": ["vmax"], "vstar": ["vstar"],
                 "tagteam": ["tag-team", "tag team-gx", "alleati", "aliados", "relevos", "escouade"], "break": ["break"],
                 "prism": ["prism-star"], "acespec": ["ace-spec"], "radiant": ["radiant"], "lvx": ["lv-x"],
                 "legend": ["legend", "legende"], "goldstar": ["gold-star"], "prime": ["prime", "primo"]})


def category_from_name(name):
    """La sigla dopo il nome (ex, GX, V...) letta dal nome stesso, in qualunque lingua."""
    n = str(name or "").strip()
    if "VMAX" in n:
        return "vmax"
    if re.search(r"VSTAR|V[ -]?ASTRO", n, re.I):
        return "vstar"
    if re.search(r"TAG TEAM|&", n):
        return "tagteam"
    if re.search(r"GX\b", n):
        return "gx"
    if re.search(r"BREAK\b", n):
        return "break"
    if re.search(r"LV\.? ?X", n):
        return "lvx"
    if re.search(r"LEGEND|LÉGENDE", n):
        return "legend"
    if re.search(r"(?:^|\s)(?:Radiant|Radioso|Radieux|Strahlendes|Radiante)\s", n):
        return "radiant"
    if re.search(r"◇|Prism Star", n):
        return "prism"
    if re.search(r"☆|\bStar$", n):
        return "goldstar"
    if re.search(r"(?:ex|EX)$", n) and not re.search(r"[a-z]{3,}ex$", n):
        return "ex"
    if re.search(r"^(?:M|Mega|Méga|Mega-)\s", n) or n.startswith("メガ"):
        return "mega"
    if re.search(r"(?:\s|[぀-ヿ가-힯一-鿿])V$", n):
        return "v"
    return ""


def kind_of(value):
    """1 Pokémon, 2 Allenatore, 3 Energia, 0 non si sa."""
    v = value.lower()
    if re.search(r"energ|エネルギー|에너지|能量", v):
        return 3
    if re.search(r"support|item|tool|stadium|trainer|technical-machine|ワザマシン|サポート|グッズ|どうぐ|道具|スタジアム|競技場|서포트|아이템|도구|스타디움|物品|支援者", v):
        return 2
    if re.search(r"pokemon|포켓몬|진화", v):
        return 1
    return 0


FINISH = {"normal": 1, "basico": 1, "básico": 1, "normale": 1, "reverse": 2, "reversa": 2, "holo": 4,
          "olografica": 4, "lenticular": 4}
SPECIAL = re.compile(r"^(stamp|pattern|family|deck|event):|^size:jumbo$|^visual:shiny$", re.I)


def fetch(after):
    q = {"select": "entry_key,card_id,name,set_code,language,collector_number,denominator,tags,"
                   "official:source_payload->set->cardCount->>official,"
                   "label,image_url,verification,cardmarket_url,cardmarket_id,source_url,release_code,"
                   "set_name:source_payload->set->>name,rarity:source_payload->>rarity,"
                   "tcgp:source_payload->variant->thirdParty->>tcgplayer,"
                   "cards(image_url,link_cardmarket,image_status,image_source)",
         "order": "entry_key.asc", "limit": "1000"}
    if after:
        q["entry_key"] = "gt." + after
    url = API + "?" + urllib.parse.urlencode(q)
    for attempt in range(6):
        try:
            req = urllib.request.Request(url, headers=HEADERS)
            with urllib.request.urlopen(req, timeout=90) as r:
                return json.loads(r.read())
        except Exception:
            if attempt == 5:
                raise
            time.sleep(5 * (attempt + 1))


def read_sources():
    """Fonte di ogni carta (tcgdex, pokumon, atlas...): prima parte di source_uid."""
    url = API.replace("catalog_search_entries", "cards")
    out, after = {}, 0
    while True:
        q = urllib.parse.urlencode({"select": "id,source_uid", "order": "id.asc", "limit": "1000", "id": "gt." + str(after)})
        for attempt in range(6):
            try:
                req = urllib.request.Request(url + "?" + q, headers=HEADERS)
                with urllib.request.urlopen(req, timeout=90) as r:
                    page = json.loads(r.read())
                break
            except Exception:
                if attempt == 5:
                    raise
                time.sleep(5 * (attempt + 1))
        for row in page:
            out[row["id"]] = (row.get("source_uid") or "legacy").split(":")[0]
        if len(page) < 1000:
            return out
        after = page[-1]["id"]


DETAIL = ("entry_key", "name", "set_code", "language", "collector_number", "denominator", "label", "tags", "image_url",
          "verification", "cardmarket_url", "cardmarket_id", "source_url", "release_code", "set_name", "rarity", "tcgp")


def detail_row(e):
    """La voce come la usa la pagina, senza i campi vuoti."""
    r = {k: e[k] for k in DETAIL if e.get(k) not in (None, "", [])}
    k = {x: y for x, y in (e.get("cards") or {}).items() if y not in (None, "")}
    if k:
        r["cards"] = k
    return r


def read_pages(table, select, order, extra=None):
    """Tutte le righe di una tabella, a pagine di 1000 ordinate per chiave."""
    out, after = [], None
    while True:
        q = {"select": select, "order": order + ".asc", "limit": "1000", **(extra or {})}
        if after is not None:
            q[order] = "gt." + str(after)
        url = BASE + "/" + table + "?" + urllib.parse.urlencode(q)
        for attempt in range(6):
            try:
                with urllib.request.urlopen(urllib.request.Request(url, headers=HEADERS), timeout=90) as r:
                    page = json.loads(r.read())
                break
            except Exception:
                if attempt == 5:
                    raise
                time.sleep(5 * (attempt + 1))
        out += page
        if len(page) < 1000:
            return out
        after = page[-1][order]


SPECIAL_TAG = re.compile(r"^(family|stamp|pattern|deck|event):")
ONCE = ("name", "set_code", "set_name", "collector_number", "denominator", "rarity", "cardmarket_url", "cardmarket_id", "cards")


def compact(rows):
    """Toglie quello che la pagina non usa o legge solo dalla prima voce di una carta (nome, espansione,
    numero, rarità, link, foto della scheda: la pagina prende il primo valore trovato)."""
    out, seen = [], set()
    for r in rows:
        r = dict(r)
        r.pop("release_code", None)
        tags = [t for t in r.pop("tags", []) if SPECIAL_TAG.search(t)]
        if tags:
            r["tags"] = tags
        if r.get("verification") == "catalog":
            r.pop("label", None)
        r.pop("verification", None)
        for k in ONCE:
            if k in r:
                if k in seen:
                    del r[k]
                else:
                    seen.add(k)
        out.append(r)
    return out


def read_offset(table, select, order):
    """Tutte le righe di una tabella con chiave composta, a pagine di 1000 (offset)."""
    out = []
    while True:
        q = {"select": select, "order": order, "limit": "1000", "offset": str(len(out))}
        url = BASE + "/" + table + "?" + urllib.parse.urlencode(q)
        for attempt in range(6):
            try:
                with urllib.request.urlopen(urllib.request.Request(url, headers=HEADERS), timeout=90) as r:
                    page = json.loads(r.read())
                break
            except Exception:
                if attempt == 5:
                    raise
                time.sleep(5 * (attempt + 1))
        out += page
        if len(page) < 1000:
            return out


def read_bindex_copy():
    """Le due tabelle del contratto bindex-v1 (vedi BINDEX.md), così come le pubblica /api/bindex."""
    sets = read_offset("set_espansioni", "sigla,tcgdex_id,nome,carte_base,carte_totali,data_uscita,lingua,aggiornato_il", "sigla")
    carte = read_offset("set_carte", "sigla,numero,variante,nome,rarita,codice,cardmarket_id,cardmarket_url,immagine,tag,aggiornato_il,eliminata",
                        "sigla,numero,variante")
    return {"contract": "bindex-v1", "set_espansioni": sets, "set_carte": carte}


def read_catalog():
    cards = {}
    after, pages, rows = "", 0, 0
    while True:
        page = fetch(after)
        pages += 1
        rows += len(page)
        for e in page:
            cid = e.get("card_id")
            if not cid:
                continue
            c = cards.setdefault(cid, {"names": [], "set": "", "lang": "", "num": "", "den": "", "official": "", "tags": set(), "rows": []})
            c["rows"].append(detail_row(e))
            if e.get("name") and not e["entry_key"].startswith("twin:"):
                c["names"].append(e["name"])
            c["set"] = c["set"] or (e.get("set_code") or "").split("@")[0]
            c["lang"] = c["lang"] or (e.get("language") or "")
            c["num"] = c["num"] or str(e.get("collector_number") or "")
            c["den"] = c["den"] or str(e.get("denominator") or "")
            c["official"] = c["official"] or str(e.get("official") or "")
            c["tags"].update(t for t in (e.get("tags") or []) if isinstance(t, str))
        if pages % 50 == 0:
            print(f"{pages} pagine, {rows} voci, {len(cards)} carte", flush=True)
        if len(page) < 1000:
            return cards, rows
        after = page[-1]["entry_key"]


def summarize(c):
    """I dati di una carta già normalizzati."""
    name = max(set(c["names"]), key=c["names"].count) if c["names"] else ""
    fam = {}
    for t in c["tags"]:
        k, _, v = t.partition(":")
        fam.setdefault(k.lower(), []).append(v)
    hp = next((int(v) for v in sorted(fam.get("hp", [])) if v.isdigit()), 0)
    stage = next((STAGE[v.lower()] for v in sorted(fam.get("stage", [])) if v.lower() in STAGE), "")
    kind = next((k for k in (kind_of(v) for v in sorted(fam.get("card-type", []))) if k), 0) or (1 if hp or stage else 0)
    ctype = "" if kind == 2 else next((TYPE[v.lower()] for v in sorted(fam.get("type", [])) if v.lower() in TYPE), "")
    reg = next((v.lower() for v in sorted(fam.get("regulation", [])) if len(v) == 1 and v.isalpha()), "")
    rar = ""
    for v in sorted(fam.get("rarity", [])):
        v = v.lower()
        if v in RARITY:
            rar = RARITY[v]
            break
        if v in SILVER and reg and reg in "ghij":
            rar = "silver"
            break
        if v in STAR_BEFORE_SV and reg not in ("g", "h", "i", "j") and not (v == "sr"):
            rar = "star"
            break
    # Carte delle espansioni promo senza rarità: sulla carta c'è il simbolo (o la scritta) promo.
    if not rar and PROMO_SET.search(c["set"].upper()) and c["set"].upper() != "SP":
        rar = "promo"
    cat = next((CAT_TAG[v.lower()] for v in sorted(fam.get("category", [])) if v.lower() in CAT_TAG), "") or category_from_name(name)
    if not cat and kind == 1:
        cat = "none"
    fin = 0
    for v in fam.get("finish", []):
        fin |= FINISH.get(v.lower(), 0)
    illus = sorted(fam.get("illustrator", []))[0] if fam.get("illustrator") else ""
    # totale mancante nel catalogo: quello dell'espansione nella fonte, solo per numeri semplici (non le promo)
    den = c["den"] or (c["official"] if c["num"].isdigit() and c["official"].isdigit() else "")
    marks = sorted(t for t in c["tags"] if SPECIAL.search(t))
    return {"name": name, "sp": species_of(name) if name else 0, "set": c["set"], "lang": "INT" if c["lang"] == "EN" else c["lang"],
            "num": c["num"].lstrip("0") or c["num"], "den": den.lstrip("0") or den, "kind": kind,
            "type": ctype, "stage": stage, "cat": cat, "hp": hp, "rar": rar, "reg": reg, "fin": fin, "illus": illus, "marks": marks}


COLUMNS = ("name", "sp", "set", "lang", "num", "den", "kind", "type", "stage", "cat", "hp", "rar", "reg", "fin", "illus")


def build(cards, rows, sources=None):
    """Raggruppa le carte uguali e restituisce intestazione e colonne."""
    canon = {}
    for x in json.loads((ROOT / "espansioni.json").read_text(encoding="utf-8")):
        for c in (x.get("codes") or [x["code"]]) + ([x["abbr"]] if x.get("abbr") else []):
            canon.setdefault(c.upper(), x["code"])
    parent = {}

    def find(a):
        while parent.setdefault(a, a) != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a

    summaries = {cid: summarize(cards[cid]) for cid in sorted(cards)}
    sources = sources or {}
    first = {}
    for cid, s in summaries.items():
        src = sources.get(cid, "")
        if s["num"] and s["den"]:
            k = ("nome", s["name"], s["lang"], s["num"], s["den"])
            if k in first:
                parent[find(cid)] = find(first[k][0][0])
            first.setdefault(k, []).append((cid, src))
        if s["num"]:
            where = canon.get(s["set"].upper(), s["set"].upper())
            k = ("specie", s["lang"], where, s["num"], s["sp"]) if s["sp"] else ("nome2", s["name"], s["lang"], where, s["num"])
            # stessa espansione e numero: si uniscono solo carte di fonti diverse (le varianti di una fonte restano)
            for other, osrc in first.get(k, []):
                if osrc != src:
                    parent[find(cid)] = find(other)
            first.setdefault(k, []).append((cid, src))
    groups = {}
    for cid, s in summaries.items():
        groups.setdefault(find(cid), []).append((cid, s))
    dicts = {k: {"": 0} for k in ("name", "set", "lang", "num", "den", "illus", "mark")}

    def idx(kind, value):
        d = dicts[kind]
        if value not in d:
            d[value] = len(d)
        return d[value]

    def common(members, field):
        vals = [m[field] for _, m in members if m[field]]
        return max(set(vals), key=vals.count) if vals else ""

    cols = {k: [] for k in COLUMNS}
    id_start, id_vals, mark_start, mark_vals = [0], [], [0], []
    for members in groups.values():
        first = members[0][1]
        for k in ("name", "set", "lang", "num", "den", "illus"):
            cols[k].append(idx(k, common(members, k) if k in ("set", "illus") else first[k]))
        cols["sp"].append(next((m["sp"] for _, m in members if m["sp"]), 0))
        cols["kind"].append(common(members, "kind") or 0)
        cols["type"].append(TYPES.index(common(members, "type")))
        cols["stage"].append(STAGES.index(common(members, "stage")))
        cat = common(members, "cat")
        cols["cat"].append(CATS.index(cat if cat != "none" or all(m["cat"] in ("none", "") for _, m in members) else ""))
        cols["hp"].append(common(members, "hp") or 0)
        cols["rar"].append(RARITIES.index(common(members, "rar")))
        reg = common(members, "reg")
        cols["reg"].append(" abcdefghijklmnopqrstuvwxyz".index(reg) if reg else 0)
        fin = 0
        for _, m in members:
            fin |= m["fin"]
        cols["fin"].append(fin)
        id_vals += [cid for cid, _ in members]
        id_start.append(len(id_vals))
        marks = sorted({t for _, m in members for t in m["marks"]})
        mark_vals += [idx("mark", t) for t in marks]
        mark_start.append(len(mark_vals))
    cols.update({"idStart": id_start, "idVals": id_vals, "markStart": mark_start, "markVals": mark_vals})
    header = {"v": 2, "generated": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "groups": len(groups),
              "cards": len(cards), "entries": rows, "values": {"type": TYPES, "stage": STAGES, "rar": RARITIES, "cat": CATS},
              "dict": {k: [v for v, _ in sorted(d.items(), key=lambda x: x[1])] for k, d in dicts.items()}}
    return header, cols


def encode(header, cols):
    """AKN2 + lunghezza dell'intestazione + intestazione JSON + colonne allineate a 4 byte."""
    blobs, layout, offset = [], {}, 0
    for name, values in cols.items():
        top = max(values) if values else 0
        kind = "B" if top < 256 else "H" if top < 65536 else "I"
        arr = array.array(kind, values)
        if sys.byteorder != "little":
            arr.byteswap()
        data = arr.tobytes()
        layout[name] = [{"B": "u8", "H": "u16", "I": "u32"}[kind], offset, len(values)]
        blobs.append(data + b"\0" * (-len(data) % 4))
        offset += len(blobs[-1])
    head = json.dumps({**header, "cols": layout}, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    head += b" " * (-(len(head) + 8) % 4)
    return b"AKN2" + struct.pack("<I", len(head)) + head + b"".join(blobs)


def write_outputs(out, header, cols, cards, links, symbols):
    out = Path(out)
    (out / "dettagli").mkdir(parents=True, exist_ok=True)
    raw = encode(header, cols)
    (out / "akinator.bin.gz").write_bytes(gzip.compress(raw, compresslevel=9, mtime=0))
    shards = {}
    starts, ids, sets = cols["idStart"], cols["idVals"], cols["set"]
    for g in range(header["groups"]):
        shard = shards.setdefault(sets[g], {})
        for cid in ids[starts[g]:starts[g + 1]]:
            rows = cards[cid]["rows"]
            for r in rows:
                t = links.get(r["entry_key"])
                if t:
                    r["bx"] = t
            shard[str(cid)] = compact(rows)
    biggest = 0
    for s, content in shards.items():
        data = json.dumps(content, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        biggest = max(biggest, len(data))
        (out / "dettagli" / f"{s}.json").write_bytes(data)
    (out / "simboli-catalogo.json").write_text(json.dumps(symbols, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    info = {"generated": header["generated"], "groups": header["groups"], "cards": header["cards"], "entries": header["entries"],
            "shards": len(shards), "bindex_links": len(links), "symbols": len(symbols),
            "index_kb": (out / "akinator.bin.gz").stat().st_size // 1024, "biggest_shard_kb": biggest // 1024}
    (out / "versione.json").write_text(json.dumps(info, indent=1), encoding="utf-8")
    print(json.dumps(info))


def main(out):
    cards, rows = read_catalog()
    sources = read_sources()
    minimum = int(os.environ.get("RICERCA_MIN_CARDS", "100000"))
    if len(cards) < minimum or len(sources) < minimum:
        raise SystemExit(f"Solo {len(cards)} carte lette: il catalogo non è completo, file non preparati.")
    links = {r["entry_key"]: f'{r["sigla"]}|{r["numero"]}|{r["variante"]}'
             for r in read_pages("catalog_export_links", "entry_key,sigla,numero,variante", "entry_key")}
    symbols = read_pages("catalog_visual_assets", "asset_key,kind,source_code,image_url,image_sha256,tag_code,tag_codes,provenance", "asset_key",
                         {"availability": "eq.available", "scope": "in.(physical,reference)",
                          "kind": "in.(promo_stamp,rarity,energy,retailer_reference)"})
    for s in symbols:
        s.pop("asset_key", None)
    copia = read_bindex_copy()
    header, cols = build(cards, rows, sources)
    write_outputs(out, header, cols, cards, links, symbols)
    copia["generated"] = header["generated"]
    if len(copia["set_carte"]) < minimum // 10:
        print("Copia per Bindex non scritta: solo", len(copia["set_carte"]), "carte")
    else:
        (Path(out) / "bindex-copia.json").write_text(json.dumps(copia, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        print(json.dumps({"bindex_copia": {"set_espansioni": len(copia["set_espansioni"]), "set_carte": len(copia["set_carte"])}}))


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "file-ricerca")
