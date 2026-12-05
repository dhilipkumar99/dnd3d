"""Copy the source floor plans (repo root *.jpg) into public/maps at web size.

Keeps the long side <= 1400 px and writes a manifest (public/maps/maps.json) with
the id, title and pixel size of each map. Run: python3 tools/prepare_maps.py
"""
import json, pathlib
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

def main():
    OUT.mkdir(parents=True, exist_ok=True)
    manifest = []
    for src in sorted(ROOT.glob('*.jpg')):
        mid = src.stem.lower()
        im = Image.open(src).convert('RGB')
        im.thumbnail((MAX_SIDE, MAX_SIDE), Image.LANCZOS)
        im.save(OUT / f'{mid}.jpg', quality=86, optimize=True, progressive=True)
        th = im.copy(); th.thumbnail((240, 240), Image.LANCZOS)
        th.save(OUT / f'{mid}.thumb.jpg', quality=80)
        manifest.append({'id': mid, 'title': TITLES.get(mid, mid.title()), 'w': im.width, 'h': im.height})
    (OUT / 'maps.json').write_text(json.dumps(manifest, indent=1))
    print(f'{len(manifest)} maps')

if __name__ == '__main__':
    main()
