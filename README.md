# PanGaia

**Live:** https://dhilipkumar99.github.io/dnd3d/

Particle-rendered 3D battle maps, built automatically from top-down art: 57 building floor
plans and 59 outdoor terrain maps (forests, rivers, cliffs, snowfields, deserts, lava fields,
sky islands). Walls
rise as dense columns of shaded particles, and buildings that would plausibly have
upper floors get them. Walls and upper floors are translucent so you can see into the
rooms on every storey. You can place small figures on the board and drag them
around. There is one figure per side, a spectral particle humanoid in the same ghostly
material as the walls: allies are a **blue** armoured knight (sword, shield, cloak) and
enemies a **red** horned brute with a great axe, and others a hooded wanderer with a staff
(green, or orange, yellow, indigo or violet), each standing in an aura of its colour.

The renderer comes from the same family as
[brainiact](https://github.com/dhilipkumar99/brainiact) and
[understandingfood](https://github.com/dhilipkumar99/understandingfood): three.js point
sprites sized in world units, a fly-in intro and a scan sweep, with orbit, pan and zoom.

## Using it

| Action | How |
| --- | --- |
| Name | **PanGaia** sits in a gilded nameplate at the top centre |
| Pick a map | Click the gold hexagon (top left) or press **M**. The drawer lists **Buildings** (57 floor plans in 7 groups, such as Taverns & Trade or Dungeons & Lairs) and **Terrain** (59 outdoor battlefields in 10 groups, such as Forests, Coasts & Islands or Snow & Ice) as small tabs. Every tab starts closed. Click one to show its maps and again to close it, or search all maps by name. A dot marks the group of the map in view. You can also upload your own image (read as a building) |
| Orbit / pan / zoom | Left-drag / right-drag / scroll. Hold the **arrow keys** or **W A S D** to pan |
| Place figures | Pick **Friendly** (**F**), **Enemy** (**X**) or **Other** (**O**), choose a size, then click the board. Other figures (bystanders, a third faction) are green by default; the dots under the buttons switch them to orange, yellow, indigo or violet |
| Add townsfolk | **Add Townsfolk** (under *Surroundings*) then click the board: each click places three villagers with a white aura in a row. **Esc** when done |
| Move a figure | Drag it across the floor, or select it and drag the **X / Y / Z** gizmo arrows (red east–west, green up–down, blue north–south), as in brainiact's scalpel. The *Selected* panel has X/Y/Z sliders in feet. **Shift+arrows** move it a square; **Alt+↑/↓** raise or lower it (flying, on a ledge) |
| Resize a figure | The **⤢** slider in *Selected* scales that one figure from 0.25× to 4× on top of its size class (double-click resets to 1×) |
| Turn a figure | Select it and switch the handles to **Turn** (**G**), then drag the ring; or use the facing slider, or **Q** / **R** (45°, Shift for 15°) |
| Delete a figure | Hover it and click the small trash icon by its name, or **Del**, or *Remove* |
| Edit a figure | Click it: rename it, change its side (and an Other figure's colour) or size, move or turn it, copy it (**C**) or remove it (**Del**) |
| Stories | The **Stories** panel lists the levels (top first). Pick one to view up to it; levels above it are ghosted (or hidden), and new figures go on it. **1** to **6**, **[** and **]** switch levels. **−** / **+** change the storey count |
| See through | *Wall opacity* (View) sets how ghostly walls and upper floors are. The default is see-through, and 1 makes them solid with true colours. *Story height* sets the height of each level |
| Fix walls & floors | **B** opens the brush. *Walls* adds or erases walls; *Upper floor* adds or erases the floor of every storey above the ground. Shift-drag erases. On uploaded maps, *Detection* and *Walls are* re-run the detector |
| Surroundings | *Surroundings* (View) picks what's around the board: **Default** (each map's own forest or landscape), a **Medieval city** of three-storey timber houses and church towers, a **Medieval town** of one- and two-storey cottages with gardens and fields, an open **Grassy field** or an open **Snowy field**. The choice applies to every map and is remembered |
| Outdoor maps | Figures stand on the ground, banks, decks and bridges. Tree crowns open up over any figure beneath them. *Terrain height* (View) exaggerates or flattens the hills, and *Tree cover* thins the canopy |
| Clean view | The **eye** button (top right) or **U** hides every panel, leaving only the scene and the figures' names; click it again to bring them back |
| Modes and cameras | Icon buttons at the top right (hover for names): **Move** (**V**), **Place** (**P**) and **Walls** (**B**); then the cameras **Angled** (**H**), **Top-down** (**T**), **Eye level** on the selected figure (**E**) and **Spin** |
| Share a scene | Export / Import writes or reads a `.dnd3d.json` file with the figures and wall edits |

Figures, wall edits and view settings are saved per map in your browser.

## How a floor plan becomes 3D

There's no hand tracing. `src/map/analyze.ts` reads each image at 288 cells on the long side:

1. **Morphological top-hats** pick out thin structures that are lighter or darker than their surroundings.
2. Each one is weighted by **smoothness**, because walls are drawn as flat bands and floors are busy.
3. **Hysteresis thresholds**, set at per-map percentiles, grow confident seeds along weaker connected pixels so whole wall runs survive.
4. Only **long, sparse components** count as walls, and the light or dark polarity with more wall-like structure wins. Pixels far from the map's dominant wall colour are dropped.
5. Small high-contrast blobs (furniture, crates, statues) get a low **relief**.

### Stories

A top-down plan only shows one level, so upper floors are *deduced*:

- `src/data/stories.ts` gives each of the 57 buildings a storey count, a name per level and a one-line reason. For example: tavern → common room plus guest rooms; keep → great hall, lord's chambers, battlements; wizard tower → five levels; crypts, caves and open-air sites stay at one. Tall single volumes (church nave, bathhouse vaults, forges) get taller storeys instead.
- `src/map/stories.ts` finds the building footprint by closing gaps in the detected walls (doorways and broken runs, widening the closing until the footprint covers a sensible share of the building) and filling what they enclose. Every upper storey gets a floor over that footprint. The largest rooms stay open for buildings with a courtyard, atrium, nave or great hall (caravanserai, monastery, keep, library, theater…).
- Walls inside the footprint are load-bearing and rise through every storey. Garden walls and stray detections stay one storey high. Upper floors are drawn as timber planks toned from the building's own floors, with each room slightly tinted.

### Particles

`src/map/build.ts` makes two layers:

- An opaque ground: 2×2 particles per cell coloured from the art, plus prop relief and a slab skirt.
- A ghostly structure: wall columns through every storey, plus the upper floors. Wall faces are faint and washed toward a light brown (the wash fades out as *Wall opacity* nears 1, which shows the art's true colours). Wall tops and floor lines glow as crisp outlines, so every room stays readable through the walls. Heights are stored in storey units, so the *Story height* slider never needs a rebuild. The shader fades the storeys above the one in view.

### The forest

`src/scene/forest.ts` surrounds every map with a thick particle forest: a mossy floor
that rises into low hills, a ragged tree line of conifers (tiered cones) and broadleaf
trees (clustered crowns), and undergrowth. It sits under a twilight sky dome and fades
into mist with distance. Any tree whose canopy would hide the board from the camera is
cut away with a dithered fade (`forestVert` follows the ray from the camera through each
canopy to the ground). So the forest frames the map from any angle without covering it.
Trees are drawn in the same fine beads as the town and city houses (`beadSize`).

### Figures

`src/scene/humanoid.ts` models each figure as an anatomical signed-distance field:
skull, jaw, nose, ears, neck, trapezius, chest and pectorals, abdomen, pelvis, glutes,
deltoids, biceps, forearms, hands, quadriceps, kneecaps, calves and feet, smoothly
blended, plus armour and weapons. About 7,000 particles are scattered evenly over its
surface (with an inset second shell for thickness) and drawn with the walls' point
sprites. Faces turned toward the camera are faint and silhouettes glow, so a figure
reads as a ghost you can see the room through. Each model is sampled once and shared.

### Walls

All 57 bundled maps use walls traced by hand from the art, in `src/data/walls.ts`. Each
trace is a set of polylines, rectangles and arcs in percent of the image. The analyser
nudges each segment sideways onto the drawn wall band, so a trace only has to be close.

Each trace also lists its doorways as `[x, y, width]`, or `[x, y, width, 2]` for a large
hall doorway: main gates, grand entrances, double doors between great rooms. A doorway
snaps to the nearest wall, reads the wall's direction, and cuts the full wall thickness.
In 3D an ordinary door leaves a lintel over the opening. A hall doorway is open almost to
the ceiling. In multi-storey buildings the wall carries on above every doorway. Doorways
still separate rooms for the storey planner, so courtyards and halls are found as before.

Automatic detection (above) still runs for uploaded maps. An audit of all 57 bundled maps
showed it isn't reliable on this art. It read wheat rows, crop beds, rails, snow and foam
edges, pews and furniture as walls. It also missed walls on stone floors that match the
walls (brewery, church, frost hall, bank). The brush fixes what remains on any map.
Edits are stored per map under a new key, so edits painted over the old detection don't
carry over.

### Other surroundings

`src/scene/surround.ts` builds the other choices in the same particles, drawn by the forest's
shader:

- **City and town.** A street grid starts from a square around the board.
  - City blocks are rings of narrow three-storey houses round a back court: a stone ground
    floor, jettied timber-framed upper storeys, lit and dark windows, gabled tile or slate
    roofs and chimneys. A few church towers rise over the roofs, and the streets are cobbled.
  - Town blocks hold one to three cottages (one or two storeys, thatch or tile) with fenced
    gardens, trees and bushes. Further out the blocks become ploughed and ripening fields
    with the odd barn.
- **Fields.** Rolling grass with blades and drifts of wildflowers, or snow with dry tufts, frost
  glitter and boulders, plus a few lone trees in the distance. The snowfield has a paler sky.

Every building and tree carries an anchor, so the shader cuts it away when it would hide the
board: when the ray through it lands on the board, when it rises above the sight line from a
low camera to the board's centre, or when it is right in front of the lens.

## Outdoor terrain

Terrain maps (`terrain_maps/` → `public/maps/`, `cat: "terrain"`) have no walls. They are
read as landscapes by `src/map/terrain.ts`, in three steps:

1. **Classify.** Each cell of the 288-cell grid gets a material: ground, water, lava, tree,
   rock, brush, built, deck, void, crystal, ice, tent or snag (a bare tree). The classifier
   reads 8 features per cell: Lab colour at two blur radii, and local texture (lightness
   variance) at two scales. Each cell takes the material of the nearest labelled prototype.
   - Prototypes come from k-means centres computed offline for each map
     (`src/data/terrainClusters.ts`, from `tools/terrain_clusters.ts`). Each map's spec in
     `src/data/terrain.ts` labels its 12 clusters with a one-letter material code.
   - A 3×3 majority filter, small-blob sweep and enclosed-hole fill clean the result.
   - Hand-drawn `paint` polygons force bridges, docks, tents and chasms.
2. **Shape.** `elev` polygons raise plateaus and sink canyons, quarries and craters with soft
   edges, over a gentle fbm roll.
   - Water, ice and lava get a surface and a bed that deepens away from the shore.
   - Rocks rise as domes. Ruins and tents rise as blocks.
   - Decks and bridges sit just above their highest bank, on posts (a 4-cell grid, plus
     posts of its own for any dock or span the grid misses).
   - Each tree blob is split into crowns by geodesic growth from its inscribed circles; any
     cell too far from its seed starts a new crown, so no crown grows huge and lifts off.
3. **Particles.** Ground beads are coloured from the art. Cliff faces with strata fill every
   drop. Brush rises in strands.
   - Crowns are round, cone (pines), cap (giant mushrooms) or palm, with trunks.
   - Crowns round off where neighbours meet, and keep closed sides wherever they are
     clipped, so no canopy top hangs as a lid. Snag branches run from the trunk to the tip.
   - Ground hidden under a crown takes the colour of the nearest open ground.
   - Last, `dropFloating` voxelizes every bead, flood-fills from the ground, and drops any
     bead the fill can't reach. Only sky islands float, by design.
   - Liquids have their own shader: rippling water, still ice, glowing lava with sparks,
     falling water where one surface steps down to another, and cloud banks under sky islands.

Figures stand on the shaped ground (`standAt`). Placing and dragging ray-march the pointer
onto the terrain. The surrounding forest follows the map's biome: snowy pines, bare sand,
open sea, a cloud sea, cave rock and so on, blending out of the board's own border colour.

To re-cluster after changing the classifier's features:

```bash
python3 tools/terrain_dump.py
node --experimental-strip-types tools/terrain_clusters.ts 12        # or list map ids
```

Re-clustering a map changes its cluster order, so its `k` labels must be checked again.

To check every map for floating geometry (it should report 0):

```bash
npx tsx tools/terrain_float.ts            # or list map ids; --json for detail
```

## Develop

```bash
npm install
npm run dev        # http://localhost:5173
npm test
npm run build
python3 tools/prepare_maps.py   # after adding floor plans (*.jpg) to the repo root, or terrain to terrain_maps/
```

Pushing to `main` deploys to GitHub Pages through `.github/workflows/deploy.yml`.
