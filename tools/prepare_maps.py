"""Copy the source maps into public/maps at web size.

Two categories:
  - buildings: floor plans at the repo root (*.jpg), id = file name
  - terrain:   outdoor battle maps in terrain_maps/, named "Title (notes).jpg";
               id = the title in kebab case, e.g. "River Ford (digital, grid).jpg" -> river-ford

Keeps the long side <= 1400 px and writes a manifest (public/maps/maps.json) with
the id, title, category and pixel size of each map. Run: python3 tools/prepare_maps.py
"""
import json, pathlib, re
from PIL import Image

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / 'public' / 'maps'
MAX_SIDE = 1400
TITLES = {
    'thievesden': "Thieves' Den", 'wizardtower': 'Wizard Tower', 'witchhut': 'Witch Hut',
    'minehall': 'Mine Hall', 'frosthall': 'Frost Hall', 'skydock': 'Sky Dock',
    'coachhouse': 'Coach House', 'clocktower': 'Clock Tower', 'bathhouse': 'Bathhouse',
    'treehouse': 'Treehouse', 'watchtower': 'Watchtower', 'drow': 'Drow Enclave',
    'beholder': "Beholder's Lair", 'sunken': 'Sunken Temple', 'lair': "Dragon's Lair",
    'guild': 'Guild Hall', 'grove': 'Druid Grove', 'cove': "Smugglers' Cove",
    'ruins': 'Overgrown Ruins', 'burrow': 'Halfling Burrow', 'warren': 'Goblin Warren',
}

# terrain titles that read better shortened
TERRAIN_TITLES = {'forest-waterfall-isometric': 'Forest Waterfall'}


def terrain_id(stem: str) -> str:
    title = stem.split(' (')[0].strip()
    return re.sub(r'[^a-z0-9]+', '-', title.lower()).strip('-')


def export(src: pathlib.Path, mid: str, title: str, cat: str, manifest: list):
    im = Image.open(src).convert('RGB')
    im.thumbnail((MAX_SIDE, MAX_SIDE), Image.LANCZOS)
    im.save(OUT / f'{mid}.jpg', quality=86, optimize=True, progressive=True)
    th = im.copy(); th.thumbnail((240, 240), Image.LANCZOS)
    th.save(OUT / f'{mid}.thumb.jpg', quality=80)
    manifest.append({'id': mid, 'title': title, 'cat': cat, 'w': im.width, 'h': im.height})


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    manifest = []
    for src in sorted(ROOT.glob('*.jpg')):
        mid = src.stem.lower()
        export(src, mid, TITLES.get(mid, mid.title()), 'buildings', manifest)
    for src in sorted((ROOT / 'terrain_maps').glob('*.jpg')):
        mid = terrain_id(src.stem)
        export(src, mid, TERRAIN_TITLES.get(mid, src.stem.split(' (')[0].strip()), 'terrain', manifest)
    (OUT / 'maps.json').write_text(json.dumps(manifest, indent=1))
    print(f"{len(manifest)} maps ({sum(m['cat'] == 'terrain' for m in manifest)} terrain)")

if __name__ == '__main__':
    main()
