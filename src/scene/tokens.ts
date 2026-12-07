// Tabletop figures: one spectral humanoid per side, made of particles like the
// buildings, with a glowing aura that says whose side it's on.
//   friendly: an armoured knight with sword, shield and cloak, in blue
//   enemy:    a hulking horned brute with a great axe, in red
//   other:    a hooded wanderer with a staff, green by default (or orange, yellow, indigo, violet)
//   townsfolk: a villager in a brimmed hat and apron with a basket, in white

import * as THREE from 'three';
import { columnFrag, columnVert, figureVert, glowFrag, motesVert, ringFrag, ringVert, structFrag } from './shaders';
import { figurePoints, type FigureModel } from './humanoid';

export type Allegiance = FigureModel;
export type SizeClass = 'tiny' | 'small' | 'medium' | 'large' | 'huge';

export interface TokenData {
  id: string;
  allegiance: Allegiance;
  size: SizeClass;
  name: string;
  /** board position in cells (world x/z) */
  x: number;
  z: number;
  /** facing, radians */
  rot: number;
  /** storey the figure stands on (0 = ground) */
  level?: number;
  /** height above that storey's floor, world units (flying, on a ledge) */
  y?: number;
  /** fine size multiplier on top of the size class, 0.25 to 4 */
  scale?: number;
  /** colour of an 'other' figure (the rainbow less the allies' blue and the enemies' red) */
  color?: OtherColor;
}

export type OtherColor = 'orange' | 'yellow' | 'green' | 'indigo' | 'violet';
export const OTHER_COLORS: Record<OtherColor, { hex: string; label: string }> = {
  orange: { hex: '#ff8a1f', label: 'Orange' },
  yellow: { hex: '#ffd42a', label: 'Yellow' },
  green: { hex: '#2fd65a', label: 'Green' },
  indigo: { hex: '#5a46ff', label: 'Indigo' },
  violet: { hex: '#b44dff', label: 'Violet' },
};
export const SIDES: Allegiance[] = ['friendly', 'enemy', 'other', 'townsfolk'];
/** the sides picked and placed one at a time; townsfolk arrive three at a time instead */
export const PLACEABLE: Allegiance[] = ['friendly', 'enemy', 'other'];

export const SCALE_MIN = 0.25, SCALE_MAX = 4;

export const AURA: Record<Allegiance, string> = { friendly: '#2f8cff', enemy: '#ff2b3c', other: OTHER_COLORS.green.hex, townsfolk: '#ffffff' };

/** a figure's colour: its side's, or for 'other' figures the colour picked for it */
export function auraOf(d: { allegiance: Allegiance; color?: OtherColor }) {
  return d.allegiance === 'other' ? OTHER_COLORS[d.color ?? 'green']?.hex ?? AURA.other : AURA[d.allegiance];
}
export const SIDE_LABEL: Record<Allegiance, string> = { friendly: 'Ally', enemy: 'Enemy', other: 'Other', townsfolk: 'Townsfolk' };
export const SIZE_SCALE: Record<SizeClass, number> = { tiny: 0.5, small: 0.8, medium: 1, large: 2, huge: 3 };

/** saves from older versions had six kinds and a neutral side */
export function normalizeToken(d: TokenData): TokenData {
  const legacy = d as TokenData & { kind?: unknown };
  delete legacy.kind;
  if (!SIDES.includes(d.allegiance)) d.allegiance = 'friendly';
  // only 'other' figures carry a colour; older saves used the field for something else
  if (d.allegiance !== 'other' || !(String(d.color) in OTHER_COLORS)) delete d.color;
  if (!(d.size in SIZE_SCALE)) d.size = 'medium';
  if (!(Number(d.y) > 0)) d.y = 0;
  const k = Number(d.scale);
  d.scale = Number.isFinite(k) && k > 0 ? Math.min(SCALE_MAX, Math.max(SCALE_MIN, k)) : 1;
  return d;
}

const geoms = new Map<Allegiance, THREE.BufferGeometry>();
function figureGeometry(side: Allegiance) {
  let g = geoms.get(side);
  if (!g) {
    const f = figurePoints(side);
    g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(f.position, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(f.normal, 3));
    g.setAttribute('aRand', new THREE.BufferAttribute(f.rand, 1));
    g.setAttribute('aShade', new THREE.BufferAttribute(f.shade, 1));
    g.setAttribute('aGlow', new THREE.BufferAttribute(f.glow, 1));
    g.setAttribute('aLayer', new THREE.BufferAttribute(f.layer, 1));
    g.computeBoundingSphere();
    geoms.set(side, g);
  }
  return g;
}

/** figure height in figure units (the models stand about 1.05 tall) */
const HEIGHT = 1.1;
const MOTES = 36;

type Shared = { uTime: { value: number }; uPixelRatio: { value: number }; uScale: { value: number } };

export class Token {
  readonly group = new THREE.Group();
  /** meshes that can be clicked */
  readonly pickables: THREE.Object3D[] = [];
  private figure = new THREE.Group();
  private ringMat: THREE.ShaderMaterial;
  private colMat: THREE.ShaderMaterial;
  private moteMat: THREE.ShaderMaterial;
  private bodyMat: THREE.ShaderMaterial;
  private body: THREE.Points;
  private hit: THREE.Mesh;
  private ring: THREE.Mesh;
  private column: THREE.Mesh;
  private motes: THREE.Points;
  private bob = Math.random() * 10;
  lift = 0;
  /** world height of one storey, set by the scene */
  storyH = 0;
  liftTarget = 0;

  constructor(public data: TokenData, private square: number, uniforms: Shared) {
    normalizeToken(data);
    const c = new THREE.Color(auraOf(data));
    this.ringMat = new THREE.ShaderMaterial({
      vertexShader: ringVert, fragmentShader: ringFrag, transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uColor: { value: c.clone() }, uTime: uniforms.uTime, uSelected: { value: 0 } },
    });
    this.colMat = new THREE.ShaderMaterial({
      vertexShader: columnVert, fragmentShader: columnFrag, transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      uniforms: { uColor: { value: c.clone() }, uTime: uniforms.uTime },
    });
    this.moteMat = new THREE.ShaderMaterial({
      vertexShader: motesVert, fragmentShader: glowFrag, transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uColor: { value: c.clone() }, uTime: uniforms.uTime, uHeight: { value: 1 }, uRadius: { value: 1 },
        uPixelRatio: uniforms.uPixelRatio, uScale: uniforms.uScale,
      },
    });
    this.bodyMat = new THREE.ShaderMaterial({
      vertexShader: figureVert, fragmentShader: structFrag, transparent: true, depthWrite: false,
      uniforms: {
        uColor: { value: c.clone() }, uTime: uniforms.uTime, uSize: { value: 0.02 }, uAlpha: { value: 0.75 },
        uSelected: { value: 0 }, uPixelRatio: uniforms.uPixelRatio, uScale: uniforms.uScale,
      },
    });

    this.ring = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.ringMat);
    this.ring.rotation.x = -Math.PI / 2;
    this.ring.position.y = 0.15;
    this.ring.renderOrder = 2;
    this.column = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 32, 1, true), this.colMat);
    this.column.renderOrder = 3;
    const mg = new THREE.BufferGeometry();
    const mr = new Float32Array(MOTES);
    for (let i = 0; i < MOTES; i++) mr[i] = Math.random();
    mg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(MOTES * 3), 3));
    mg.setAttribute('aRand', new THREE.BufferAttribute(mr, 1));
    this.motes = new THREE.Points(mg, this.moteMat);
    this.motes.frustumCulled = false;
    this.motes.renderOrder = 4;

    this.body = new THREE.Points(figureGeometry(data.allegiance), this.bodyMat);
    this.body.renderOrder = 5;
    // an invisible capsule takes the clicks
    this.hit = new THREE.Mesh(
      new THREE.CylinderGeometry(0.24, 0.24, HEIGHT, 12),
      new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, colorWrite: false }),
    );
    this.hit.position.y = HEIGHT / 2;
    this.figure.add(this.body, this.hit);

    this.group.add(this.ring, this.column, this.motes, this.figure);
    this.group.userData.token = this;
    this.rebuild();
  }

  /** refresh after a size or side change */
  rebuild() {
    const d = normalizeToken(this.data);
    const sc = this.worldSize;
    const aura = new THREE.Color(auraOf(d));
    this.body.geometry = figureGeometry(d.allegiance);
    this.figure.scale.setScalar(sc);
    this.bodyMat.uniforms.uSize.value = 0.017 * sc;
    const fr = 0.5 * sc;
    this.ring.scale.set(fr * 3.0, fr * 3.0, 1);
    const ch = 1.6 * sc;
    this.column.scale.set(fr * 0.95, ch, fr * 0.95);
    this.column.position.y = ch / 2;
    this.moteMat.uniforms.uHeight.value = ch * 1.1;
    this.moteMat.uniforms.uRadius.value = fr * 0.95;
    for (const m of [this.ringMat, this.colMat, this.moteMat, this.bodyMat]) m.uniforms.uColor.value.copy(aura);
    // white light adds up in all three channels: dim it so it doesn't drown the figure
    if (d.allegiance === 'townsfolk') { this.ringMat.uniforms.uColor.value.multiplyScalar(0.5); this.colMat.uniforms.uColor.value.multiplyScalar(0.4); }
    this.pickables.length = 0;
    this.pickables.push(this.hit, this.ring);
    this.sync();
  }

  setSelected(on: boolean) {
    this.ringMat.uniforms.uSelected.value = on ? 1 : 0;
    this.bodyMat.uniforms.uSelected.value = on ? 1 : 0;
  }

  /** world height of the floor this figure stands on */
  /** outdoor maps: the height of the ground under (x, z) */
  ground?: (x: number, z: number) => number;

  baseY() {
    if (this.ground) return this.ground(this.data.x, this.data.z);
    const l = this.data.level ?? 0;
    return l * this.storyH + (l > 0 ? 0.6 : 0);
  }

  /** world height of the figure's middle, where the move gizmo sits */
  get midY() { return this.worldSize * HEIGHT * 0.5; }

  /** world size of the figure: board square times size class times fine scale */
  get worldSize() { return SIZE_SCALE[this.data.size] * (this.data.scale ?? 1) * this.square; }

  sync() {
    this.group.position.set(this.data.x, this.baseY() + (this.data.y ?? 0), this.data.z);
    this.figure.rotation.y = this.data.rot;
  }

  tick(dt: number, t: number) {
    this.lift += (this.liftTarget - this.lift) * Math.min(1, dt * 14);
    this.figure.position.y = this.lift * this.square * 0.6 + Math.sin(t * 2 + this.bob) * 0.02 * this.square * this.lift;
  }

  dispose() {
    // the figure geometry is shared between tokens; everything else is ours
    this.ring.geometry.dispose(); this.column.geometry.dispose(); this.motes.geometry.dispose();
    this.hit.geometry.dispose(); (this.hit.material as THREE.Material).dispose();
    this.ringMat.dispose(); this.colMat.dispose(); this.moteMat.dispose(); this.bodyMat.dispose();
  }
}
