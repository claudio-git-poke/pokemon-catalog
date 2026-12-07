"""Legge la rarità stampata sulle carte asiatiche (es. «108/187 SR») dalle foto, con Tesseract.

Uso: ocr-rarita.py <elenco.json.gz> <uscita.jsonl> <parte> <parti>
Si accetta una lettura solo se tutte le prove (ritagli e soglie diverse) danno lo stesso codice,
tra quelli che esistono davvero. Le foto non si conservano.
"""
import gzip, json, os, re, subprocess, sys, tempfile, time, threading, urllib.request
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
from PIL import Image, ImageOps
import warnings; warnings.filterwarnings('ignore')

CODES = {'C', 'U', 'R', 'RR', 'RRR', 'SR', 'HR', 'UR', 'AR', 'SAR', 'CHR', 'CSR', 'S', 'SSR', 'K', 'PR', 'TR', 'A', 'MA', 'BWR', 'ACE', 'MUR', 'SHR'}
PAT = re.compile(r'\b\d{2,3}\s*/\s*\d{2,3}\s*[\'’‘"]?\s*([A-Z]{1,3})\b')


def ocr(img):
    with tempfile.NamedTemporaryFile(suffix='.png') as f:
        img.save(f.name)
        return subprocess.run(['tesseract', f.name, 'stdout', '--psm', '6', '-l', 'eng'], capture_output=True, text=True, timeout=60).stdout


def tries(im):
    w, h = im.size
    yield ImageOps.autocontrast(im.crop((0, int(h * .90), int(w * .50), h)).resize((int(w * .5 * 3), int(h * .1 * 3))))
    for box in ((0, .88, .55, 1.0), (0, .92, .45, .985), (.05, .89, .5, .97)):
        c = im.crop((int(w * box[0]), int(h * box[1]), int(w * box[2]), int(h * box[3])))
        c = c.resize((c.width * 4, c.height * 4), Image.LANCZOS)
        for inv in (False, True):
            g = ImageOps.autocontrast(c)
            yield (ImageOps.invert(g) if inv else g).point(lambda p: 255 if p > 140 else 0)


def read(item):
    try:
        data = urllib.request.urlopen(item['url'], timeout=40).read()
        im = Image.open(BytesIO(data)).convert('L')
        found = []
        for i, img in enumerate(tries(im)):
            found += [m for m in PAT.findall(ocr(img)) if m in CODES]
            if i == 0 and found:
                break
        codes = set(found)
        return {'id': item['id'], 'code': codes.pop() if len(codes) == 1 else None, 'seen': sorted(set(found))}
    except Exception as e:
        return {'id': item['id'], 'error': str(e)[:80]}


def main():
    src, out, part, parts = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4])
    items = [x for x in json.load(gzip.open(src)) if x['id'] % parts == part]
    done = {json.loads(l)['id'] for l in open(out)} if os.path.exists(out) else set()
    items = [x for x in items if x['id'] not in done]
    deadline = time.time() + float(os.environ.get('OCR_MINUTES', '320')) * 60
    lock = threading.Lock()
    with open(out, 'a') as f, ThreadPoolExecutor(2) as ex:
        def one(x):
            if time.time() > deadline:
                return
            r = read(x)
            if 'known' in x:
                r['known'] = x['known']
            with lock:
                f.write(json.dumps(r) + '\n')
                f.flush()
            time.sleep(0.2)
        list(ex.map(one, items))
    print('letti', sum(1 for _ in open(out)))


main()
