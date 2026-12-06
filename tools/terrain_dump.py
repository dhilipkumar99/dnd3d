"""Downsample every terrain map to the classifier's grid (288 cells on the long side) as raw
RGB, for tools/terrain_clusters.ts. Run from the repo root: python3 tools/terrain_dump.py"""
import json, pathlib
from PIL import Image

root = pathlib.Path(__file__).resolve().parent.parent
out = root / '.terrain_raw'
out.mkdir(exist_ok=True)
meta = {}
for m in json.load(open(root / 'public/maps/maps.json')):
    if m.get('cat') != 'terrain':
        continue
    im = Image.open(root / f"public/maps/{m['id']}.jpg").convert('RGB')
    W, H = im.size; L = max(W, H)
    w = max(8, int(W * 288 / L + 0.5)); h = max(8, int(H * 288 / L + 0.5))
    (out / f"{m['id']}.rgb").write_bytes(im.resize((w, h), Image.BOX).tobytes())
    meta[m['id']] = [w, h]
json.dump(meta, open(out / 'meta.json', 'w'))
print(f'{len(meta)} terrain maps -> {out}')
