// From a ground-floor wall mask to a multi-storey plan.
//
// 1. Building footprint = the area enclosed by the walls after closing gaps up to
//    about two squares wide (doorways, broken detections), with holes filled.
// 2. Every upper storey gets a floor over that footprint, except the largest few
//    rooms when the building has a courtyard, atrium or double-height hall.
// 3. Walls inside the footprint are load-bearing and rise the full height; garden
//    walls, fences and stray detections outside it stay one storey.

import { components, dilate, erode, flood } from './analyze';

export interface StoryPlan {
  stories: number;
  /** cells that carry an upper floor (all upper storeys share the same footprint) */
  slab: Uint8Array;
  /** room id per slab cell, for tinting rooms differently (-1 = none) */
  room: Int32Array;
  /** wall cells that rise through every storey */
  structural: Uint8Array;
  /** building footprint, slightly grown (walls and doorways inside it carry upper storeys) */
  foot: Uint8Array;
}

export function planStories(walls: Uint8Array, w: number, h: number, stories: number, openLargest = 0): StoryPlan {
  const n = w * h;
  const slab = new Uint8Array(n);
  const room = new Int32Array(n).fill(-1);
  if (stories <= 1) return { stories: 1, slab, room, structural: walls.slice(), foot: new Uint8Array(n) };

  const border: number[] = [];
  for (let x = 0; x < w; x++) border.push(x, (h - 1) * w + x);
  for (let y = 0; y < h; y++) border.push(y * w, y * w + w - 1);

  // extent of the building: bounding box of the substantial wall clusters
  let x0 = w, x1 = 0, y0 = h, y1 = 0;
  for (const px of components(walls, w, h).slice(1)) {
    if (px.length < n * 0.002) continue;
    for (const i of px) { const x = i % w, y = (i / w) | 0; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  const boxArea = Math.max(1, (x1 - x0) * (y1 - y0));

  // footprint: close gaps, fill what the walls enclose, open back up. Broken walls
  // need a wider closing; escalate until the footprint covers half the extent.
  let foot: Uint8Array = new Uint8Array(n);
  for (const f of [0.05, 0.075, 0.1, 0.125]) {
    const R = Math.max(4, Math.round(Math.max(w, h) * f));
    const thick = dilate(walls, w, h, R);
    const outside = new Uint8Array(n);
    for (let i = 0; i < n; i++) outside[i] = thick[i] ? 0 : 1;
    const reach = flood(outside, w, h, border);
    let cand: Uint8Array = new Uint8Array(n);
    for (let i = 0; i < n; i++) cand[i] = reach[i] ? 0 : 1;
    cand = erode(cand, w, h, R - 1);
    // keep substantial pieces only (drops lone fences and path edges)
    const kept = new Uint8Array(n);
    let area = 0;
    for (const px of components(cand, w, h).slice(1)) if (px.length > n * 0.02) { for (const i of px) kept[i] = 1; area += px.length; }
    foot = kept;
    if (area >= boxArea * 0.5) break;
  }

  // rooms inside the footprint, separated by slightly thickened walls
  const sep = dilate(walls, w, h, 2);
  const inner = new Uint8Array(n);
  let footArea = 0;
  for (let i = 0; i < n; i++) { if (foot[i]) footArea++; if (foot[i] && !sep[i]) inner[i] = 1; }
  const rooms = components(inner, w, h).slice(1).sort((a, b) => b.length - a.length);
  let opened = 0;
  const open = new Uint8Array(n);
  for (const px of rooms) {
    if (opened >= openLargest) break;
    // a "room" that is most of the building means the walls leaked; don't open it
    if (px.length > footArea * 0.55 || px.length < footArea * 0.04) continue;
    for (const i of px) open[i] = 1;
    opened++;
  }
  const openGrown = dilate(open, w, h, 2);
  rooms.forEach((px, k) => { for (const i of px) room[i] = k; });

  for (let i = 0; i < n; i++) slab[i] = foot[i] && !walls[i] && !openGrown[i] ? 1 : 0;
  // fill room ids into the wall-gap margin so tints cover the slab
  for (let pass = 0; pass < 3; pass++) for (let i = 0; i < n; i++) {
    if (!slab[i] || room[i] >= 0) continue;
    const x = i % w;
    room[i] = x > 0 && room[i - 1] >= 0 ? room[i - 1] : x < w - 1 && room[i + 1] >= 0 ? room[i + 1] : i >= w && room[i - w] >= 0 ? room[i - w] : i + w < n && room[i + w] >= 0 ? room[i + w] : -1;
  }

  const footNear = dilate(foot, w, h, 1);
  const structural = new Uint8Array(n);
  for (let i = 0; i < n; i++) structural[i] = walls[i] && footNear[i] ? 1 : 0;
  return { stories, slab, room, structural, foot: footNear };
}
