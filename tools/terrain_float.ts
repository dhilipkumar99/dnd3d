// Audit every terrain map for floating geometry: rebuild each map the way the app does,
// voxelize its solid and canopy particles, flood-fill from the ground through touching
// voxels, and report whatever the fill can't reach (it hangs in the air with nothing under
// it). Sky-island maps float by design and are only checked within each island.
//
//   python3 tools/terrain_dump.py            (once, writes .terrain_raw/)
//   npx tsx tools/terrain_float.ts [map-id …] [--json]
import { readFileSync } from 'node:fs';
import { buildTerrain, classify, MATS, shapeTerrain, type PointBuffers } from '../src/map/terrain';
import { TERRAIN } from '../src/data/terrain';
import { CLUSTERS } from '../src/data/terrainClusters';

const RAW = '.terrain_raw';
const meta: Record<string, [number, number]> = JSON.parse(readFileSync(`${RAW}/meta.json`, 'utf8'));
const args = process.argv.slice(2);
const json = args.includes('--json');
const ids = args.filter((a) => !a.startsWith('--'));
const list = ids.length ? ids : Object.keys(meta).sort();

function hashSeed(id: string) {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return (h >>> 0) % 100000;
}

export interface Floater { n: number; src: string; mat: string; x: number; z: number; y: number; gap: number }

export function audit(id: string) {
  const [w, h] = meta[id];
  const spec = TERRAIN[id];
  const rgb = new Uint8Array(readFileSync(`${RAW}/${id}.rgb`));
  const sub = 2;
  const color = new Uint8Array(w * h * 12);
  for (let y = 0; y < h * sub; y++) for (let x = 0; x < w * sub; x++) {
    const s = (((y / sub) | 0) * w + ((x / sub) | 0)) * 3, d = (y * w * sub + x) * 3;
    color[d] = rgb[s]; color[d + 1] = rgb[s + 1]; color[d + 2] = rgb[s + 2];
  }
  const sq = Math.min(w, h) / (spec.squares ?? 32);
  const seed = hashSeed(id);
  const mats = classify(rgb, w, h, spec, CLUSTERS[id] ?? []);
  const shape = shapeTerrain(mats, w, h, spec, sq, seed);
  const b = buildTerrain({ shape, color, sub, biome: spec.biome, seed, crown: spec.crown });

  // voxels: one cell across and one tall, about a bead's drawn size (beads render ~0.8 across)
  const VY = 1;
  const ox = w / 2, oz = h / 2;
  // the grid starts at the lowest bead, as the app's own pruning does, so a bead that just
  // straddles a voxel boundary is judged the same way
  let y0 = Infinity, yMax = -Infinity;
  for (const p of [b.solid, b.canopy]) for (let i = 1; i < p.position.length; i += 3) { y0 = Math.min(y0, p.position[i]); yMax = Math.max(yMax, p.position[i]); }
  const ny = Math.ceil((yMax - y0) / VY) + 2;
  const key = (vx: number, vy: number, vz: number) => (vz * w + vx) * ny + vy;
  const occ = new Map<number, { n: number; src: number }>();
  const cellOf = new Map<number, number>();
  const add = (p: PointBuffers, src: number) => {
    for (let i = 0; i < p.count; i++) {
      const vx = Math.floor(p.position[i * 3] + ox), vz = Math.floor(p.position[i * 3 + 2] + oz);
      if (vx < 0 || vz < 0 || vx >= w || vz >= h) continue;
      const vy = Math.max(0, Math.min(ny - 1, Math.floor((p.position[i * 3 + 1] - y0) / VY)));
      const k = key(vx, vy, vz);
      const o = occ.get(k);
      if (o) o.n++; else { occ.set(k, { n: 1, src }); cellOf.set(k, vz * w + vx); }
    }
  };
  add(b.solid, 0);
  add(b.canopy, 1);

  // seeds: the lowest voxel of every column (the ground, a bed, a chasm floor)
  const low = new Int32Array(w * h).fill(-1);
  for (const k of occ.keys()) {
    const vy = k % ny, c = (k - vy) / ny;
    if (low[c] < 0 || vy < low[c]) low[c] = vy;
  }
  const reached = new Set<number>();
  const q: number[] = [];
  const sky = spec.biome === 'sky';
  for (let c = 0; c < w * h; c++) {
    if (low[c] < 0) continue;
    // over open sky the lowest bead is an island's underside, not ground
    if (sky && MATS[shape.mats[c]] === 'void') continue;
    const k = c * ny + low[c];
    reached.add(k); q.push(k);
  }
  while (q.length) {
    const k = q.pop()!;
    const vy = k % ny, c = (k - vy) / ny, vx = c % w, vz = (c / w) | 0;
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      const x = vx + dx, z = vz + dz, yy = vy + dy;
      if (x < 0 || z < 0 || x >= w || z >= h || yy < 0 || yy >= ny) continue;
      const kk = key(x, yy, z);
      if (!reached.has(kk) && occ.has(kk)) { reached.add(kk); q.push(kk); }
    }
  }

  // cluster what wasn't reached
  const floaters: Floater[] = [];
  const done = new Set<number>();
  for (const k0 of occ.keys()) {
    if (reached.has(k0) || done.has(k0)) continue;
    const st = [k0]; done.add(k0);
    let n = 0, sx = 0, sz = 0, sy = 0, minY = Infinity, gapSum = 0;
    const srcN = [0, 0];
    const matN = new Map<number, number>();
    while (st.length) {
      const k = st.pop()!;
      const o = occ.get(k)!;
      const vy = k % ny, c = (k - vy) / ny, vx = c % w, vz = (c / w) | 0;
      n += o.n; srcN[o.src] += o.n; sx += vx * o.n; sz += vz * o.n; sy += (y0 + vy * VY) * o.n;
      minY = Math.min(minY, y0 + vy * VY);
      gapSum += (y0 + vy * VY - (y0 + Math.max(0, low[c]) * VY)) * o.n;
      matN.set(shape.mats[c], (matN.get(shape.mats[c]) ?? 0) + o.n);
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
        const x = vx + dx, z = vz + dz, yy = vy + dy;
        if (x < 0 || z < 0 || x >= w || z >= h || yy < 0 || yy >= ny) continue;
        const kk = key(x, yy, z);
        if (occ.has(kk) && !reached.has(kk) && !done.has(kk)) { done.add(kk); st.push(kk); }
      }
    }
    const mat = [...matN.entries()].sort((a, c) => c[1] - a[1])[0][0];
    floaters.push({ n, src: srcN[1] > srcN[0] ? 'canopy' : 'solid', mat: MATS[mat], x: +(sx / n / w * 100).toFixed(1), z: +(sz / n / h * 100).toFixed(1), y: +(sy / n).toFixed(1), gap: +(gapSum / n / sq).toFixed(2) });
  }
  floaters.sort((a, c) => c.n - a.n);

  // water hanging off an edge: a liquid bead whose neighbouring column has nothing as high
  let wallLess = 0;
  const top = new Float32Array(w * h).fill(-Infinity);
  for (const k of occ.keys()) { const vy = k % ny, c = (k - vy) / ny; top[c] = Math.max(top[c], y0 + vy * VY); }
  for (let i = 0; i < w * h; i++) {
    const lv = shape.liquid[i];
    if (!Number.isFinite(lv)) continue;
    const x = i % w, y = (i / w) | 0;
    for (const [nx, nz] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) {
      if (nx < 0 || nz < 0 || nx >= w || nz >= h) continue;
      const j = nz * w + nx;
      if (Number.isFinite(shape.liquid[j])) continue;
      if (top[j] < lv - sq * 0.6 && MATS[shape.mats[j]] !== 'void') { wallLess++; break; }
    }
  }
  const total = b.solid.count + b.canopy.count;
  const floating = floaters.reduce((s, f) => s + f.n, 0);
  return { id, sq: +sq.toFixed(2), total, floating, clusters: floaters.length, wallLess, floaters };
}

const rows = list.map(audit);
if (json) console.log(JSON.stringify(rows, null, 1));
else {
  let all = 0;
  for (const r of rows) {
    all += r.floating;
    const big = r.floaters.filter((f) => f.n >= 3).slice(0, 6).map((f) => `${f.src}/${f.mat}@${f.x},${f.z} n${f.n} gap${f.gap}sq`).join('  ');
    console.log(`${r.id.padEnd(28)} float ${String(r.floating).padStart(6)} in ${String(r.clusters).padStart(4)}  wall-less water ${String(r.wallLess).padStart(4)}  ${big}`);
  }
  console.log(`total floating beads: ${all}`);
}
