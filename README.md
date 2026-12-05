# DND3D

**Live:** https://dhilipkumar99.github.io/dnd3d/

Particle-rendered 3D battle maps, built automatically from top-down floor plans. Walls
rise as dense columns of shaded particles: solid enough to read as a building, grainy
enough to stay holographic. You can place small figures on the board and drag them
around. Enemies glow with a **red aura**, friendlies with a **blue** one, and neutrals with gold.

The renderer comes from the same family as
[brainiact](https://github.com/dhilipkumar99/brainiact) and
[understandingfood](https://github.com/dhilipkumar99/understandingfood): three.js point
sprites sized in world units, a fly-in intro and a scan sweep, with orbit, pan and zoom.

## Using it

| Action | How |
| --- | --- |
| Pick a map | Click the title (top left) or press **M**. 57 maps ship with the site, or upload your own image |
| Orbit / pan / zoom | Left-drag / right-drag / scroll |
| Place figures | Pick Fighter, Caster, NPC, Monster, Beast or Undead, choose a side and size, then click the board |
| Move a figure | Drag it (it lifts off its base while held) |
| Edit a figure | Click it: rename it, change its side, size or paint, turn it (**Q**/**R**), copy it (**D**) or remove it (**Del**) |
| Fix walls | **W** opens the wall brush: drag to add, Shift-drag or choose Erase to remove. *Detection* and *Walls are* re-run the detector |
| Cameras | **H** angled, **T** top-down, **E** eye level on the selected figure, Spin |
| Share a scene | Export / Import writes or reads a `.dnd3d.json` file with the figures and wall edits |

Figures, wall edits and view settings are saved per map in your browser.

## How a floor plan becomes 3D

There's no hand tracing. `src/map/analyze.ts` reads each image at 288 cells on the long side:

1. **Morphological top-hats** pick out thin structures that are lighter or darker than their surroundings.
2. Each one is weighted by **smoothness**, because walls are drawn as flat bands and floors are busy.
3. **Hysteresis thresholds**, set at per-map percentiles, grow confident seeds along weaker connected pixels so whole wall runs survive.
4. Only **long, sparse components** count as walls, and the light or dark polarity with more wall-like structure wins. Pixels far from the map's dominant wall colour are dropped.
5. Small high-contrast blobs (furniture, crates, statues) get a low **relief**.

`src/map/build.ts` turns the grid into about 0.5M particles: a floor of 2×2 particles per
cell coloured from the art, wall columns (the shader stretches them to the wall-height
slider) with darker feet and brighter caps, and a slab skirt around the board.

Detection is heuristic. It's strong on drawn architecture (bathhouse, bank, guild,
library, monastery, palace, prison) and looser on organic maps (treehouse, sky dock,
galleon). For those, the wall brush is the intended fix.

## Develop

```bash
npm install
npm run dev        # http://localhost:5173
npm test
npm run build
python3 tools/prepare_maps.py   # after adding floor plans (*.jpg) to the repo root
```

Pushing to `main` deploys to GitHub Pages through `.github/workflows/deploy.yml`.
