// Spectral humanoid figures as particle shells.
//
// Each figure is an anatomical signed-distance field: skull, jaw, neck, trapezius,
// chest, pectorals, abdomen, pelvis, glutes, deltoids, upper arms, forearms, hands,
// thighs, calves and feet, smoothly blended, plus the figure's gear. Particles are
// sampled evenly over its surface (points within a thin band of the zero level,
// projected onto it), with a second inset shell for thickness, the same way the
// buildings are made of particles. Normals come from the field's gradient and drive
// the ghostly rim glow in the shader.
//
// Figure units: feet on y = 0, top of the head at y ~ 1, facing +z.

function mulberry32(a: number) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type FigureModel = 'friendly' | 'enemy' | 'other' | 'townsfolk';

export interface FigurePoints {
  position: Float32Array;
  normal: Float32Array;
  rand: Float32Array;
  /** brightness: skin/cloth darker, armour and steel brighter */
  shade: Float32Array;
  /** 1 for glowing details (eyes) */
  glow: Float32Array;
  /** 0 = outer shell, 1 = inner shell */
  layer: Float32Array;
  count: number;
}

type V = [number, number, number];
type SDF = ((x: number, y: number, z: number) => number) & { b?: [number, number, number, number] };
/** tag an SDF with a bounding sphere so far-away parts can be skipped */
const bound = (f: SDF, c: V, r: number): SDF => { f.b = [c[0], c[1], c[2], r]; return f; };
interface Part { d: SDF; shade: number; group: 'body' | 'gear' }

// ───────────────────────── primitives ─────────────────────────

const len3 = (x: number, y: number, z: number) => Math.sqrt(x * x + y * y + z * z);
const norm = (v: V): V => { const l = len3(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V, b: V): V => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a: V, s: number): V => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const lerp = (a: V, b: V, t: number): V => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

function ellipsoid(c: V, r: V): SDF {
  return bound((x, y, z) => {
    const qx = (x - c[0]) / r[0], qy = (y - c[1]) / r[1], qz = (z - c[2]) / r[2];
    const k0 = len3(qx, qy, qz);
    const k1 = len3(qx / r[0], qy / r[1], qz / r[2]);
    return k1 === 0 ? -Math.min(r[0], r[1], r[2]) : (k0 * (k0 - 1)) / k1;
  }, c, Math.max(r[0], r[1], r[2]));
}

/** tapered capsule from a (radius ra) to b (radius rb) */
function limb(a: V, b: V, ra: number, rb: number): SDF {
  const ba = sub(b, a);
  const l2 = dot(ba, ba);
  return bound((x, y, z) => {
    const pa: V = [x - a[0], y - a[1], z - a[2]];
    const h = Math.min(1, Math.max(0, dot(pa, ba) / l2));
    const d = len3(pa[0] - ba[0] * h, pa[1] - ba[1] * h, pa[2] - ba[2] * h);
    return d - (ra + (rb - ra) * h);
  }, lerp(a, b, 0.5), Math.sqrt(l2) / 2 + Math.max(ra, rb));
}

/** box centred at c with unit axes u, v, w and half extents h */
function obox(c: V, u: V, v: V, h: V): SDF {
  const w = norm(cross(u, v));
  return bound((x, y, z) => {
    const p: V = [x - c[0], y - c[1], z - c[2]];
    const qx = Math.abs(dot(p, u)) - h[0], qy = Math.abs(dot(p, v)) - h[1], qz = Math.abs(dot(p, w)) - h[2];
    return len3(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qy, qz), 0);
  }, c, len3(h[0], h[1], h[2]));
}

/** flat disc centred at c facing n */
function disc(c: V, n: V, r: number, halfT: number): SDF {
  return bound((x, y, z) => {
    const p: V = [x - c[0], y - c[1], z - c[2]];
    const a = dot(p, n);
    const rad = len3(p[0] - n[0] * a, p[1] - n[1] * a, p[2] - n[2] * a);
    const dx = rad - r, dy = Math.abs(a) - halfT;
    return Math.min(Math.max(dx, dy), 0) + len3(Math.max(dx, 0), Math.max(dy, 0), 0);
  }, c, Math.hypot(r, halfT));
}

function smin(a: number, b: number, k: number) {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

// ───────────────────────── anatomy ─────────────────────────

interface Pose {
  /** forward lean of the upper body, radians */
  lean: number;
  /** torso / limb bulk multiplier */
  bulk: number;
  shoulderW: number;
  hip: [V, V]; knee: [V, V]; ankle: [V, V];
  shoulder: [V, V]; elbow: [V, V]; wrist: [V, V];
  head: V;
}

/** rotate upper-body points forward about the pelvis */
function leaner(lean: number, pivotY: number) {
  const c = Math.cos(lean), s = Math.sin(lean);
  return (p: V): V => {
    const y = p[1] - pivotY, z = p[2];
    return [p[0], pivotY + y * c - z * s, z * c + y * s];
  };
}

function body(pose: Pose, parts: Part[], U: (p: V) => V) {
  const b = pose.bulk;
  const P = (d: SDF, shade = 0.55) => parts.push({ d, shade, group: 'body' });
  const h = pose.head;
  // head: cranium, face, jaw, nose, brow, ears
  P(ellipsoid(U(h), [0.056, 0.068, 0.062]));
  P(ellipsoid(U(add(h, [0, 0.014, -0.018])), [0.058, 0.058, 0.058]));
  P(ellipsoid(U(add(h, [0, -0.04, 0.014])), [0.042, 0.036, 0.046]));
  P(ellipsoid(U(add(h, [0, -0.008, 0.058])), [0.011, 0.018, 0.014]), 0.65);
  P(ellipsoid(U(add(h, [0, 0.012, 0.048])), [0.046, 0.012, 0.018]));
  for (const sx of [-1, 1]) P(ellipsoid(U(add(h, [sx * 0.056, -0.004, -0.006])), [0.01, 0.02, 0.014]));
  // neck and trapezius
  const neck = add(h, [0, -0.09, -0.012]);
  P(limb(U(neck), U(add(h, [0, -0.04, -0.004])), 0.034 * b, 0.03));
  for (const s of [0, 1]) P(limb(U(add(neck, [0, -0.005, -0.01])), U(add(pose.shoulder[s], [0, 0.015, -0.012])), 0.042 * b, 0.03 * b));
  // torso
  const sw = pose.shoulderW;
  P(ellipsoid(U([0, 0.73, 0.004]), [0.12 * sw, 0.104, 0.078 * b]));
  for (const sx of [-1, 1]) P(ellipsoid(U([sx * 0.055 * sw, 0.745, 0.044 * b]), [0.064 * sw, 0.05, 0.04 * b]));
  P(ellipsoid(U([0, 0.625, 0.006]), [0.098 * b, 0.09, 0.068 * b]));
  P(ellipsoid(U([0, 0.515, 0]), [0.112 * b, 0.075, 0.078 * b]));
  for (const sx of [-1, 1]) P(ellipsoid([sx * 0.05 * b, 0.49, -0.044 * b], [0.058 * b, 0.064, 0.05 * b]));
  // arms
  for (const s of [0, 1]) {
    const sh = pose.shoulder[s], el = pose.elbow[s], wr = pose.wrist[s];
    P(ellipsoid(U(sh), [0.05 * b, 0.055 * b, 0.052 * b]));                       // deltoid
    P(limb(U(sh), U(el), 0.04 * b, 0.03 * b));                                     // upper arm
    P(ellipsoid(U(lerp(sh, el, 0.5)), [0.036 * b, 0.06, 0.04 * b]));             // biceps
    P(limb(U(el), U(wr), 0.031 * b, 0.022 * b));                                   // forearm
    P(ellipsoid(U(lerp(el, wr, 0.28)), [0.034 * b, 0.05, 0.034 * b]));           // forearm muscle
    const dir = norm(sub(wr, el));
    P(ellipsoid(U(add(wr, mul(dir, 0.036))), [0.022, 0.04, 0.03]), 0.6);           // hand
  }
  // legs (not leaned)
  for (const s of [0, 1]) {
    const hp = pose.hip[s], kn = pose.knee[s], an = pose.ankle[s];
    P(limb(hp, kn, 0.066 * b, 0.043 * b));                                         // thigh
    P(ellipsoid(lerp(hp, kn, 0.4), [0.06 * b, 0.1, 0.064 * b]));                  // quadriceps
    P(ellipsoid(add(kn, [0, 0, 0.03]), [0.03, 0.03, 0.022]));                      // kneecap
    P(limb(kn, an, 0.04 * b, 0.025));                                               // shin
    P(ellipsoid(add(lerp(kn, an, 0.3), [0, 0, -0.022]), [0.04 * b, 0.068, 0.042 * b])); // calf
    P(ellipsoid(add(an, [0, -0.026, 0.045]), [0.032, 0.024, 0.072]), 0.5);       // foot
  }
}

function friendlyParts(): Part[] {
  const pose: Pose = {
    lean: 0, bulk: 1, shoulderW: 1, head: [0, 0.93, 0.008],
    hip: [[-0.064, 0.49, 0], [0.064, 0.49, 0]],
    knee: [[-0.072, 0.275, 0.012], [0.08, 0.275, 0]],
    ankle: [[-0.088, 0.055, -0.01], [0.098, 0.055, -0.022]],
    shoulder: [[-0.158, 0.79, -0.004], [0.158, 0.79, -0.004]],
    elbow: [[-0.205, 0.625, 0.04], [0.205, 0.62, 0.0]],
    wrist: [[-0.17, 0.565, 0.18], [0.218, 0.47, 0.075]],
  };
  const parts: Part[] = [];
  const I = (p: V) => p;
  body(pose, parts, I);
  const G = (d: SDF, shade: number) => parts.push({ d, shade, group: 'gear' });
  // hair swept back
  G(ellipsoid([0, 0.958, -0.014], [0.062, 0.05, 0.064]), 0.45);
  // breastplate, belt, tassets, pauldrons, bracers, greaves
  G(ellipsoid([0, 0.722, 0.01], [0.13, 0.112, 0.088]), 0.95);
  G(ellipsoid([0, 0.568, 0.004], [0.106, 0.02, 0.078]), 0.75);
  for (const sx of [-1, 1]) {
    G(obox([sx * 0.06, 0.505, 0.06], norm([1, 0, sx * 0.4]), norm([0, 1, 0.15]), [0.045, 0.05, 0.006]), 0.85);
    G(ellipsoid([sx * 0.168, 0.8, -0.002], [0.064, 0.042, 0.066]), 1);
  }
  for (const s of [0, 1]) {
    G(limb(lerp(pose.elbow[s], pose.wrist[s], 0.4), lerp(pose.elbow[s], pose.wrist[s], 0.92), 0.035, 0.028), 0.9);
    G(limb(lerp(pose.knee[s], pose.ankle[s], 0.15), lerp(pose.knee[s], pose.ankle[s], 0.85), 0.046, 0.034), 0.9);
  }
  // cloak hanging from the shoulders
  G(obox([0, 0.47, -0.095], [1, 0, 0], norm([0, 1, 0.16]), [0.15, 0.33, 0.007]), 0.4);
  G(ellipsoid([0, 0.8, -0.07], [0.15, 0.03, 0.04]), 0.45);
  // sword, point down at the right side
  const grip: V = [0.226, 0.445, 0.095];
  const tip: V = [0.262, 0.03, 0.22];
  const bd = norm(sub(tip, grip));
  const side = norm(cross(bd, [0, 0, 1]));
  G(limb(add(grip, mul(bd, -0.05)), add(grip, mul(bd, 0.03)), 0.012, 0.012), 0.5);
  G(ellipsoid(add(grip, mul(bd, -0.058)), [0.016, 0.016, 0.016]), 1);
  G(obox(add(grip, mul(bd, 0.04)), side, bd, [0.055, 0.008, 0.012]), 1);
  const bladeA = add(grip, mul(bd, 0.048));
  const blen = len3(...sub(tip, bladeA));
  G(obox(lerp(bladeA, tip, 0.5), side, bd, [0.016, blen / 2, 0.004]), 1);
  // round shield on the left forearm
  const sn = norm([-0.35, 0.05, 0.94]);
  const sc: V = [-0.205, 0.6, 0.215];
  G(disc(sc, sn, 0.13, 0.008), 0.85);
  G(ellipsoid(add(sc, mul(sn, 0.014)), [0.028, 0.028, 0.028]), 1);
  return parts;
}

function enemyParts(): { parts: Part[]; eyes: V[] } {
  const pose: Pose = {
    lean: 0.2, bulk: 1.28, shoulderW: 1.3, head: [0, 0.905, 0.045],
    hip: [[-0.085, 0.47, 0], [0.085, 0.47, 0]],
    knee: [[-0.115, 0.26, 0.045], [0.12, 0.265, 0.02]],
    ankle: [[-0.135, 0.055, -0.005], [0.145, 0.055, -0.03]],
    shoulder: [[-0.2, 0.785, 0], [0.2, 0.785, 0]],
    elbow: [[-0.275, 0.62, 0.08], [0.285, 0.6, 0.02]],
    wrist: [[-0.24, 0.5, 0.21], [0.31, 0.45, 0.1]],
  };
  const U = leaner(pose.lean, 0.5);
  const parts: Part[] = [];
  body(pose, parts, U);
  const G = (d: SDF, shade: number) => parts.push({ d, shade, group: 'gear' });
  // horned helm with a slit visor
  const h = pose.head;
  G(ellipsoid(U(add(h, [0, 0.02, -0.004])), [0.068, 0.064, 0.072]), 0.95);
  G(obox(U(add(h, [0, -0.03, 0.04])), [1, 0, 0], [0, 1, 0], [0.05, 0.028, 0.032]), 0.9);
  for (const sx of [-1, 1]) {
    const a = U(add(h, [sx * 0.055, 0.04, 0])), m = U(add(h, [sx * 0.12, 0.08, -0.03])), t = U(add(h, [sx * 0.14, 0.15, 0.02]));
    G(limb(a, m, 0.02, 0.013), 0.8);
    G(limb(m, t, 0.013, 0.002), 0.8);
  }
  // spiked pauldrons, chest harness, belt, loincloth, bracers
  for (const s of [0, 1]) {
    const sx = s ? 1 : -1;
    const sh = pose.shoulder[s];
    G(ellipsoid(U(add(sh, [sx * 0.01, 0.02, 0])), [0.085, 0.055, 0.085]), 1);
    for (const [dx, dz] of [[0.01, 0.03], [0.03, -0.02], [-0.02, -0.01]]) {
      const base = U(add(sh, [sx * (0.02 + dx), 0.06, dz]));
      const tipP = U(add(sh, [sx * (0.07 + dx), 0.14, dz]));
      G(limb(base, tipP, 0.016, 0.001), 1);
    }
    G(limb(U(lerp(pose.elbow[s], pose.wrist[s], 0.35)), U(lerp(pose.elbow[s], pose.wrist[s], 0.9)), 0.045, 0.036), 0.9);
  }
  G(limb(U([-0.15, 0.8, 0.06]), U([0.1, 0.6, 0.1]), 0.016, 0.016), 0.8);
  G(ellipsoid(U([0, 0.555, 0.004]), [0.135, 0.024, 0.1]), 0.75);
  G(obox([0, 0.4, 0.085], [1, 0, 0], norm([0, 1, 0.1]), [0.07, 0.11, 0.006]), 0.4);
  // great axe in the right hand
  const hand = U(add(pose.wrist[1], [0, -0.03, 0.02]));
  const lo: V = add(hand, [0.01, -0.34, 0.06]);
  const hi: V = add(hand, [-0.02, 0.36, -0.04]);
  G(limb(lo, hi, 0.013, 0.013), 0.5);
  const hd = norm(sub(hi, lo));
  const out = norm(cross(hd, [0, 0, 1]));
  const head = add(lerp(lo, hi, 0.9), mul(out, -0.07));
  G(obox(head, out, hd, [0.07, 0.085, 0.006]), 1);
  G(obox(add(lerp(lo, hi, 0.9), mul(out, 0.045)), out, hd, [0.04, 0.018, 0.008]), 1);
  // glowing eyes behind the visor slit
  const eyes = [-1, 1].map((sx) => U(add(h, [sx * 0.022, -0.004, 0.074])));
  return { parts, eyes };
}

/** a hooded wanderer in a long robe, leaning on a tall staff topped with an orb */
function otherParts(): { parts: Part[]; eyes: V[] } {
  const pose: Pose = {
    lean: 0.04, bulk: 0.95, shoulderW: 0.95, head: [0, 0.925, 0.012],
    hip: [[-0.06, 0.49, 0], [0.06, 0.49, 0]],
    knee: [[-0.066, 0.275, 0.01], [0.07, 0.275, 0]],
    ankle: [[-0.078, 0.055, -0.006], [0.084, 0.055, -0.012]],
    shoulder: [[-0.15, 0.79, -0.004], [0.15, 0.79, -0.004]],
    elbow: [[-0.19, 0.625, 0.01], [0.205, 0.65, 0.03]],
    wrist: [[-0.2, 0.47, 0.06], [0.222, 0.6, 0.118]],
  };
  const U = leaner(pose.lean, 0.5);
  const parts: Part[] = [];
  body(pose, parts, U);
  const G = (d: SDF, shade: number) => parts.push({ d, shade, group: 'gear' });
  const h = pose.head;
  // deep hood, open at the face, and a cowl over the shoulders
  G(ellipsoid(U(add(h, [0, 0.022, -0.026])), [0.082, 0.09, 0.088]), 0.55);
  G(ellipsoid(U(add(h, [0, -0.07, -0.03])), [0.1, 0.05, 0.085]), 0.5);
  G(ellipsoid(U([0, 0.79, -0.01]), [0.19, 0.06, 0.1]), 0.5);
  // the long robe, flaring to the ground, with a sash and its hanging tail
  G(ellipsoid(U([0, 0.68, 0.004]), [0.128, 0.13, 0.09]), 0.45);
  G(limb([0, 0.56, 0], [0, 0.04, -0.01], 0.105, 0.19), 0.42);
  G(ellipsoid(U([0, 0.56, 0.004]), [0.118, 0.022, 0.088]), 0.8);
  G(obox([0.05, 0.44, 0.086], norm([1, 0, 0.2]), norm([0, 1, 0.1]), [0.018, 0.1, 0.005]), 0.75);
  // wide sleeves over the forearms
  for (const s of [0, 1]) G(limb(U(lerp(pose.elbow[s], pose.wrist[s], 0.1)), U(lerp(pose.elbow[s], pose.wrist[s], 0.85)), 0.036, 0.05), 0.45);
  // a satchel at the left hip
  G(obox([-0.13, 0.47, 0.02], norm([0.3, 0, 1]), [0, 1, 0], [0.05, 0.045, 0.022]), 0.6);
  // the staff, gripped in the right hand, with a knotted head and an orb
  const foot: V = [0.24, 0.0, 0.13], top: V = [0.232, 1.03, 0.118];
  G(limb(foot, top, 0.011, 0.013), 0.55);
  G(ellipsoid(lerp(foot, top, 0.93), [0.02, 0.03, 0.02]), 0.6);
  G(ellipsoid(add(top, [0, 0.03, 0]), [0.032, 0.032, 0.032]), 1);
  // eyes glinting in the hood's shadow
  const eyes = [-1, 1].map((sx) => U(add(h, [sx * 0.021, 0.0, 0.058])));
  return { parts, eyes };
}

/** townsfolk: a villager in a brimmed straw hat, belted tunic and apron, a basket on one arm */
function townsfolkParts(): Part[] {
  const pose: Pose = {
    lean: 0.02, bulk: 0.95, shoulderW: 0.93, head: [0, 0.915, 0.01],
    hip: [[-0.06, 0.49, 0], [0.06, 0.49, 0]],
    knee: [[-0.066, 0.275, 0.012], [0.068, 0.275, 0.006]],
    ankle: [[-0.074, 0.055, -0.004], [0.078, 0.055, -0.01]],
    shoulder: [[-0.148, 0.785, -0.004], [0.148, 0.785, -0.004]],
    elbow: [[-0.185, 0.63, -0.01], [0.195, 0.63, 0.0]],
    wrist: [[-0.195, 0.475, 0.03], [0.19, 0.565, 0.115]],
  };
  const U = leaner(pose.lean, 0.5);
  const parts: Part[] = [];
  body(pose, parts, U);
  const G = (d: SDF, shade: number) => parts.push({ d, shade, group: 'gear' });
  const h = pose.head;
  // straw hat: a wide brim and a rounded crown
  G(disc(U(add(h, [0, 0.05, -0.006])), norm([0, 1, 0.08]), 0.135, 0.006), 0.85);
  G(ellipsoid(U(add(h, [0, 0.075, -0.008])), [0.074, 0.055, 0.074]), 0.75);
  // rolled collar, loose tunic skirted to the knee, and a belt
  G(ellipsoid(U([0, 0.815, 0]), [0.085, 0.022, 0.07]), 0.6);
  G(ellipsoid(U([0, 0.68, 0.004]), [0.13, 0.13, 0.092]), 0.45);
  G(limb([0, 0.55, 0], [0, 0.34, 0], 0.108, 0.135), 0.45);
  G(ellipsoid(U([0, 0.555, 0.004]), [0.122, 0.018, 0.092]), 0.7);
  // apron down the front, bright against the tunic
  G(obox([0, 0.42, 0.128], [1, 0, 0], norm([0, 1, -0.12]), [0.075, 0.125, 0.006]), 0.95);
  // rolled sleeves
  for (const s of [0, 1]) G(limb(U(pose.shoulder[s]), U(pose.elbow[s]), 0.05, 0.046), 0.5);
  // a basket hung from the right forearm: bowl, rim and loop handle
  const k: V = [0.21, 0.45, 0.12];
  G(ellipsoid(k, [0.075, 0.045, 0.06]), 0.6);
  G(disc(add(k, [0, 0.022, 0]), [0, 1, 0], 0.076, 0.006), 0.85);
  const hoop = (a: number): V => [k[0] + Math.cos(a) * 0.066, k[1] + 0.02 + Math.sin(a) * 0.095, k[2]];
  for (let i = 0; i < 6; i++) G(limb(hoop((i / 6) * Math.PI), hoop(((i + 1) / 6) * Math.PI), 0.007, 0.007), 0.7);
  return parts;
}

// ───────────────────────── sampling ─────────────────────────

function evaluate(parts: Part[], x: number, y: number, z: number): [number, number] {
  let bodyD = Infinity, gearD = Infinity, best = Infinity, shade = 0.55;
  for (const p of parts) {
    const b = p.d.b!;
    // outside a part's bounding sphere by a margin its exact distance can't matter
    const lb = len3(x - b[0], y - b[1], z - b[2]) - b[3];
    const d = lb > 0.06 ? lb : p.d(x, y, z);
    if (p.group === 'body') bodyD = bodyD === Infinity ? d : smin(bodyD, d, 0.028);
    else gearD = gearD === Infinity ? d : Math.min(gearD, d);
    if (d < best) { best = d; shade = p.shade; }
  }
  return [smin(bodyD, gearD, 0.006), shade];
}

const cache = new Map<FigureModel, FigurePoints>();

export function figurePoints(model: FigureModel): FigurePoints {
  const hit = cache.get(model);
  if (hit) return hit;
  const rng = mulberry32(model === 'friendly' ? 11 : model === 'enemy' ? 23 : model === 'other' ? 37 : 53);
  let parts: Part[], eyes: V[] = [];
  if (model === 'friendly') parts = friendlyParts();
  else if (model === 'enemy') ({ parts, eyes } = enemyParts());
  else if (model === 'other') ({ parts, eyes } = otherParts());
  else parts = townsfolkParts();

  const target = model === 'friendly' ? 6500 : model === 'enemy' ? 7500 : 7000;
  const band = 0.006, e = 0.0015;
  const box = { x0: -0.42, x1: 0.42, y0: -0.01, y1: 1.12, z0: -0.2, z1: 0.36 };
  const pos: number[] = [], nor: number[] = [], shd: number[] = [], glw: number[] = [], lay: number[] = [];
  // coarse occupancy: only cells the surface passes through get candidates, which
  // keeps sampling uniform over the surface at a fraction of the cost
  const cs = 0.025;
  const nx = Math.ceil((box.x1 - box.x0) / cs), ny = Math.ceil((box.y1 - box.y0) / cs), nz = Math.ceil((box.z1 - box.z0) / cs);
  const cells: number[] = [];
  const reach = cs * 0.87 + band;
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const d = evaluate(parts, box.x0 + (i + 0.5) * cs, box.y0 + (j + 0.5) * cs, box.z0 + (k + 0.5) * cs)[0];
    if (Math.abs(d) <= reach) cells.push(i, j, k);
  }
  const nc = cells.length / 3;
  for (let tries = 0; tries < 400000 && pos.length / 3 < target; tries++) {
    const c = Math.floor(rng() * nc) * 3;
    let x = box.x0 + (cells[c] + rng()) * cs, y = box.y0 + (cells[c + 1] + rng()) * cs, z = box.z0 + (cells[c + 2] + rng()) * cs;
    const [d0] = evaluate(parts, x, y, z);
    if (Math.abs(d0) > band) continue;
    // one Newton step onto the surface along the (forward-difference) gradient
    const f0 = d0;
    let gx = evaluate(parts, x + e, y, z)[0] - f0;
    let gy = evaluate(parts, x, y + e, z)[0] - f0;
    let gz = evaluate(parts, x, y, z + e)[0] - f0;
    const gl = len3(gx, gy, gz) || 1;
    gx /= gl; gy /= gl; gz /= gl;
    x -= gx * f0; y -= gy * f0; z -= gz * f0;
    if (y < 0) continue;
    const [dn, shade] = evaluate(parts, x, y, z);
    if (Math.abs(dn) > 0.0025) continue;
    pos.push(x, y, z); nor.push(gx, gy, gz); shd.push(shade); glw.push(0); lay.push(0);
    // an inset shell gives the figure body, like the walls' stacked layers
    if (rng() < 0.45) { pos.push(x - gx * 0.011, y - gy * 0.011, z - gz * 0.011); nor.push(gx, gy, gz); shd.push(shade * 0.8); glw.push(0); lay.push(1); }
  }
  for (const c of eyes) for (let i = 0; i < 24; i++) {
    pos.push(c[0] + (rng() - 0.5) * 0.012, c[1] + (rng() - 0.5) * 0.005, c[2] + rng() * 0.006);
    nor.push(0, 0, 1); shd.push(1); glw.push(1); lay.push(0);
  }
  const n = shd.length;
  const rand = new Float32Array(n);
  for (let i = 0; i < n; i++) rand[i] = rng();
  const out: FigurePoints = {
    position: new Float32Array(pos), normal: new Float32Array(nor), rand,
    shade: new Float32Array(shd), glow: new Float32Array(glw), layer: new Float32Array(lay), count: n,
  };
  cache.set(model, out);
  return out;
}
