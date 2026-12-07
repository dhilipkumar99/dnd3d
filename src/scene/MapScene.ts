import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { analyze, type AnalyzeOptions, type MapGrid } from '../map/analyze';
import { buildFloor, buildStructure } from '../map/build';
import { planStories, type StoryPlan } from '../map/stories';
import { canopyVert, dustVert, forestVert, glowFrag, liquidFrag, liquidVert, mapFrag, mapVert, ringFrag, ringVert, skyFrag, skyVert, sparkFrag, sparkVert, structFrag, structVert } from './shaders';
import { buildForest, LOOKS, type ForestLook } from './forest';
import { buildSurround, SURROUNDS, type Surround } from './surround';
import { buildTerrain, classify, shapeTerrain, standAt, type PointBuffers, type TerrainShape, type TerrainSpec } from '../map/terrain';

/** figures whose spot the tree crowns open up over */
const MAX_FIGS = 24;

const HORIZON = new THREE.Color('#33463b');
const ZENITH = new THREE.Color('#0e1a26');
const HORIZON0 = HORIZON.clone(), ZENITH0 = ZENITH.clone();
/** a paler, colder sky over the snowfield */
const SNOW_SKY = { horizon: new THREE.Color('#6f7f8f'), zenith: new THREE.Color('#1d2b3b') };

/** the average colour of a map's outer border, for the surroundings to blend out of */
function borderColor(rgb: Uint8Array, w: number, h: number): [number, number, number] {
  let r = 0, g = 0, b = 0, n = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (x > 3 && y > 3 && x < w - 4 && y < h - 4) continue;
    const i = (y * w + x) * 3;
    r += rgb[i]; g += rgb[i + 1]; b += rgb[i + 2]; n++;
  }
  return [r / n / 255 * 0.8, g / n / 255 * 0.8, b / n / 255 * 0.8];
}
import { auraOf, Token, type TokenData } from './tokens';

export type Mode = 'select' | 'place' | 'walls';

/** cells on the long side of the analysis grid */
export const GRID_LONG = 288;
/** wall particle layers per storey */
const WALL_LAYERS = 12;

export interface ViewSettings {
  /** storey height in grid squares (5 ft each) */
  storySquares: number;
  /** wall and upper-floor opacity, 0..1 */
  opacity: number;
  labels: boolean;
  /** figure size multiplier */
  figureScale: number;
  relief: number;
  /** outdoor maps: how much of the tree canopy is drawn, 0..1 */
  cover: number;
  /** what surrounds the board: each map's own forest or biome ('default'), a city, a town, open grass or snow */
  surround: Surround;
}

export class MapScene {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly controls: OrbitControls;
  private composer: EffectComposer;
  private clock = new THREE.Clock();
  private shared = { uTime: { value: 0 }, uPixelRatio: { value: 1 }, uScale: { value: 800 } };

  private grid?: MapGrid;
  private color2?: Uint8ClampedArray;
  private rgb1?: Uint8Array;
  private edits: Uint8Array = new Uint8Array(0);
  private slabEdits: Uint8Array = new Uint8Array(0);
  private walls: Uint8Array = new Uint8Array(0);
  private plan?: StoryPlan;
  private points?: THREE.Points;
  private structure?: THREE.Points;
  private mapMat: THREE.ShaderMaterial;
  private structMat: THREE.ShaderMaterial;
  /** storeys for this map, the largest rooms left open, and per-map height scale */
  stories = 1;
  private openLargest = 0;
  private heightScale = 1;
  /** storey in focus: storeys above it are ghosted (or hidden) */
  focus = 0;
  hideAbove = false;
  private dust?: THREE.Points;
  private forest?: THREE.Points;
  private forestMat: THREE.ShaderMaterial;
  /** what the surroundings were last built from, to rebuild them when the choice changes */
  private envArgs?: { w: number; h: number; look?: ForestLook; edge: [number, number, number] };
  private dustMat: THREE.ShaderMaterial;
  private introStart = -1;
  private span = 300;
  /** grid cells per 5 ft square */
  square = 9;

  private tokens = new Map<string, Token>();
  private selected: Token | null = null;
  private drag: { token: Token; offset: THREE.Vector3; moved: boolean } | null = null;
  private painting = false;
  private paintValue = 1;
  private down: { x: number; y: number; button: number } | null = null;
  private raycaster = new THREE.Raycaster();
  private ndc = new THREE.Vector2();
  private ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private cursor: THREE.Mesh;
  private cursorMat: THREE.ShaderMaterial;
  private labelLayer: HTMLElement;
  /** x/y/z move gizmo on the selected figure, as in brainiact's scalpel */
  private gizmo: TransformControls;
  private anchor = new THREE.Object3D();
  private gizmoDragging = false;
  /** arrow keys held down, for keyboard panning */
  private panKeys = new Set<string>();
  /** move (x/y/z arrows) or turn (a yaw ring) */
  gizmoMode: 'translate' | 'rotate' = 'translate';
  /** figure under the pointer, which gets the trash button */
  private hovered: Token | null = null;
  private trash: HTMLButtonElement;
  private trashHover = false;
  private trashTimer = 0;
  private labels = new Map<string, HTMLElement>();
  private rebuildPending = false;
  private lastRebuild = 0;
  private camAnim: { from: THREE.Vector3; to: THREE.Vector3; tFrom: THREE.Vector3; tTo: THREE.Vector3; t: number } | null = null;

  mode: Mode = 'select';
  brush = { radius: 3, erase: false, target: 'walls' as 'walls' | 'floor' };
  placeTemplate: Omit<TokenData, 'id' | 'x' | 'z' | 'rot' | 'name'> & { name?: string } = {
    allegiance: 'friendly', size: 'medium',
  };
  view: ViewSettings = { storySquares: 2.4, opacity: 0.1, labels: true, figureScale: 1.35, relief: 1, cover: 1, surround: 'default' };

  /** the outdoor map in view, if any: its shape gives figures their footing */
  private terrain?: { shape: TerrainShape; spec: TerrainSpec; seed: number };
  private tObjs: THREE.Points[] = [];
  private liquidMat: THREE.ShaderMaterial;
  private canopyMat: THREE.ShaderMaterial;
  private sparkMat: THREE.ShaderMaterial;
  get isTerrain() { return !!this.terrain; }

  onSelect?: (t: TokenData | null) => void;
  onTokensChanged?: () => void;
  onWallsChanged?: () => void;
  onPlace?: (t: TokenData) => void;
  onNoFloor?: () => void;

  constructor(private host: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setClearColor(HORIZON, 1);
    this.renderer.toneMapping = THREE.NoToneMapping;
    host.appendChild(this.renderer.domElement);
    this.shared.uPixelRatio.value = this.renderer.getPixelRatio();

    this.camera = new THREE.PerspectiveCamera(38, 1, 0.5, 6000);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.maxPolarAngle = Math.PI * 0.47;
    this.controls.screenSpacePanning = false;
    this.controls.autoRotateSpeed = 0.5;
    this.controls.addEventListener('start', () => { this.camAnim = null; });

    // twilight sky over the forest
    const sky = new THREE.Mesh(new THREE.SphereGeometry(4000, 32, 16), new THREE.ShaderMaterial({
      vertexShader: skyVert, fragmentShader: skyFrag, side: THREE.BackSide, depthWrite: false,
      uniforms: { uHorizon: { value: HORIZON }, uZenith: { value: ZENITH }, uGround: { value: new THREE.Color('#121a14') } },
    }));
    sky.renderOrder = -10;
    sky.frustumCulled = false;
    this.scene.add(sky);
    this.scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x2a2018, 1.6));
    const sun = new THREE.DirectionalLight(0xfff1dc, 2.2);
    sun.position.set(-1, 2, 1.2);
    this.scene.add(sun);

    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    // no bloom: it cost ~50 fps on integrated GPUs; auras glow through additive blending instead
    this.composer.addPass(new OutputPass());

    this.mapMat = new THREE.ShaderMaterial({
      vertexShader: mapVert,
      fragmentShader: mapFrag,
      uniforms: {
        uTime: this.shared.uTime, uPixelRatio: this.shared.uPixelRatio, uScale: this.shared.uScale,
        uIntro: { value: 0 }, uRelief: { value: 1 }, uSize: { value: 0.8 }, uScanZ: { value: -999 },
      },
    });
    this.structMat = new THREE.ShaderMaterial({
      vertexShader: structVert,
      fragmentShader: structFrag,
      transparent: true,
      depthWrite: false,
      uniforms: {
        uTime: this.shared.uTime, uPixelRatio: this.shared.uPixelRatio, uScale: this.shared.uScale,
        uIntro: this.mapMat.uniforms.uIntro, uScanZ: this.mapMat.uniforms.uScanZ,
        uStoryH: { value: 20 }, uLayers: { value: WALL_LAYERS }, uSize: { value: 0.8 }, uSlabSize: { value: 1.5 },
        uOpacity: { value: 0.1 }, uSlabOpacity: { value: 0.13 }, uFocus: { value: 0 }, uGhost: { value: 0.07 }, uTint: { value: 1 },
      },
    });
    this.forestMat = new THREE.ShaderMaterial({
      vertexShader: forestVert, fragmentShader: mapFrag,
      uniforms: {
        uTime: this.shared.uTime, uPixelRatio: this.shared.uPixelRatio, uScale: this.shared.uScale,
        uCam: { value: new THREE.Vector3() }, uHalf: { value: new THREE.Vector2(1, 1) }, uFeather: { value: 20 },
        uFogColor: { value: HORIZON }, uFogDensity: { value: 0.001 },
      },
    });
    this.dustMat = new THREE.ShaderMaterial({
      vertexShader: dustVert, fragmentShader: glowFrag, transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: this.shared.uTime, uPixelRatio: this.shared.uPixelRatio, uScale: this.shared.uScale,
        uWallH: this.structMat.uniforms.uStoryH, uColor: { value: new THREE.Color('#ffd9a0') },
      },
    });

    const common = () => ({
      uTime: this.shared.uTime, uPixelRatio: this.shared.uPixelRatio, uScale: this.shared.uScale,
      uIntro: this.mapMat.uniforms.uIntro, uRelief: this.mapMat.uniforms.uRelief,
    });
    this.liquidMat = new THREE.ShaderMaterial({
      vertexShader: liquidVert, fragmentShader: liquidFrag, transparent: true, depthWrite: false,
      uniforms: { ...common(), uSize: { value: 0.9 } },
    });
    this.canopyMat = new THREE.ShaderMaterial({
      vertexShader: canopyVert, fragmentShader: mapFrag,
      uniforms: { ...common(), uSize: { value: 0.8 }, uCover: { value: 1 }, uFigs: { value: Array.from({ length: MAX_FIGS }, () => new THREE.Vector4()) } },
    });
    this.sparkMat = new THREE.ShaderMaterial({
      vertexShader: sparkVert, fragmentShader: sparkFrag, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { ...common(), uSize: { value: 2.2 } },
    });

    this.cursorMat = new THREE.ShaderMaterial({
      vertexShader: ringVert, fragmentShader: ringFrag, transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uColor: { value: new THREE.Color('#ffffff') }, uTime: this.shared.uTime, uSelected: { value: 0 } },
    });
    this.cursor = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.cursorMat);
    this.cursor.rotation.x = -Math.PI / 2;
    this.cursor.visible = false;
    this.cursor.renderOrder = 5;
    this.scene.add(this.cursor);

    this.labelLayer = document.createElement('div');
    this.labelLayer.className = 'labels';
    host.appendChild(this.labelLayer);

    const el = this.renderer.domElement;
    el.addEventListener('pointerdown', (e) => this.pointerDown(e));
    el.addEventListener('pointermove', (e) => this.pointerMove(e));
    el.addEventListener('pointerup', (e) => this.pointerUp(e));
    el.addEventListener('pointerleave', () => { this.cursor.visible = false; this.setHover(null); });
    el.addEventListener('dblclick', (e) => {
      const t = this.pickToken(e);
      if (t) this.focusOn(new THREE.Vector3(t.data.x, t.group.position.y, t.data.z));
    });
    el.addEventListener('contextmenu', (e) => e.preventDefault());

    // registered after our own pointer listeners, so pointerDown can see gizmo.axis
    this.gizmo = new TransformControls(this.camera, el);
    this.gizmo.setSize(0.8);
    this.gizmo.setSpace('world');
    this.gizmo.addEventListener('dragging-changed', (e) => {
      this.gizmoDragging = !!e.value;
      this.controls.enabled = !e.value;
      if (this.selected) this.selected.liftTarget = 0;
      if (!e.value) this.onTokensChanged?.();
    });
    this.gizmo.addEventListener('objectChange', () => this.anchorMoved());
    this.scene.add(this.anchor, this.gizmo.getHelper());

    this.trash = document.createElement('button');
    this.trash.className = 'trash';
    this.trash.title = 'Remove figure';
    this.trash.innerHTML = '<svg viewBox="0 0 16 16" width="12" height="12" fill="currentColor"><path d="M6 1.5h4l.5 1H14v1.6H2V2.5h3.5zM3.2 5h9.6l-.7 9.1a1 1 0 0 1-1 .9H4.9a1 1 0 0 1-1-.9zm2.6 1.6.3 6.6h1.2l-.2-6.6zm3.1 0-.2 6.6h1.2l.3-6.6z"/></svg>';
    this.trash.style.display = 'none';
    this.trash.addEventListener('pointerenter', () => { this.trashHover = true; clearTimeout(this.trashTimer); });
    this.trash.addEventListener('pointerleave', () => { this.trashHover = false; this.setHover(null); });
    this.trash.addEventListener('click', (e) => {
      e.stopPropagation();
      const t = this.hovered;
      this.trashHover = false;
      this.hideTrash();
      if (t) this.removeToken(t.data.id);
    });
    host.appendChild(this.trash);

    new ResizeObserver(() => this.resize()).observe(host);
    this.resize();
    this.renderer.setAnimationLoop(() => this.tick());
  }

  // ───────────────────────────── map ─────────────────────────────

  /** Analyse the image and build the particle board. */
  loadImage(img: HTMLImageElement, edits: Uint8Array | null, slabEdits: Uint8Array | null, opts: AnalyzeOptions,
    stories: { stories: number; openLargest?: number; heightScale?: number }) {
    this.clearTerrain();
    const long = Math.max(img.naturalWidth, img.naturalHeight);
    const k = GRID_LONG / long;
    const w = Math.max(8, Math.round(img.naturalWidth * k));
    const h = Math.max(8, Math.round(img.naturalHeight * k));
    const rgba = sample(img, w, h);
    const rgb = new Uint8Array(w * h * 3);
    for (let i = 0; i < w * h; i++) { rgb[i * 3] = rgba[i * 4]; rgb[i * 3 + 1] = rgba[i * 4 + 1]; rgb[i * 3 + 2] = rgba[i * 4 + 2]; }
    this.rgb1 = rgb;
    const c2 = sample(img, w * 2, h * 2);
    const c2rgb = new Uint8ClampedArray(w * h * 12);
    for (let i = 0; i < w * h * 4; i++) { c2rgb[i * 3] = c2[i * 4]; c2rgb[i * 3 + 1] = c2[i * 4 + 1]; c2rgb[i * 3 + 2] = c2[i * 4 + 2]; }
    this.color2 = c2rgb;
    this.grid = analyze(rgb, w, h, opts);
    this.edits = edits && edits.length === w * h ? edits : new Uint8Array(w * h);
    this.slabEdits = slabEdits && slabEdits.length === w * h ? slabEdits : new Uint8Array(w * h);
    this.stories = Math.max(1, stories.stories);
    this.openLargest = stories.openLargest ?? 0;
    this.heightScale = stories.heightScale ?? 1;
    this.focus = this.stories - 1;
    this.structMat.uniforms.uFocus.value = this.focus;
    this.span = Math.max(w, h);
    this.square = Math.min(w, h) / 24;
    this.buildForest(w, h, undefined, borderColor(rgb, w, h));
    this.applyStoryHeight();
    this.composeWalls();
    this.rebuild(true);
    this.home(false);
  }

  /**
   * Build an outdoor battlefield: classify the art into ground, water, trees, rock…,
   * shape it into hills, banks and cliffs, and raise it in particles. Figures stand on it.
   */
  loadTerrain(img: HTMLImageElement, spec: TerrainSpec, centroids: number[][], seed = 7) {
    const long = Math.max(img.naturalWidth, img.naturalHeight);
    const k = GRID_LONG / long;
    const w = Math.max(8, Math.round(img.naturalWidth * k));
    const h = Math.max(8, Math.round(img.naturalHeight * k));
    const rgba = sample(img, w, h);
    const rgb = new Uint8Array(w * h * 3);
    for (let i = 0; i < w * h; i++) { rgb[i * 3] = rgba[i * 4]; rgb[i * 3 + 1] = rgba[i * 4 + 1]; rgb[i * 3 + 2] = rgba[i * 4 + 2]; }
    const c2 = sample(img, w * 2, h * 2);
    const c2rgb = new Uint8ClampedArray(w * h * 12);
    for (let i = 0; i < w * h * 4; i++) { c2rgb[i * 3] = c2[i * 4]; c2rgb[i * 3 + 1] = c2[i * 4 + 1]; c2rgb[i * 3 + 2] = c2[i * 4 + 2]; }
    this.rgb1 = rgb;
    this.color2 = c2rgb;
    this.square = Math.min(w, h) / (spec.squares ?? 32);
    const mats = classify(rgb, w, h, spec, centroids);
    const shape = shapeTerrain(mats, w, h, spec, this.square, seed);
    this.terrain = { shape, spec, seed };
    // an empty wall grid keeps the shared board bookkeeping (bounds, clamps, saves) working
    const n = w * h;
    this.grid = { w, h, kind: new Uint8Array(n), relief: new Float32Array(n), autoWalls: new Uint8Array(n), doors: new Uint8Array(n) };
    this.edits = new Uint8Array(n);
    this.slabEdits = new Uint8Array(n);
    this.stories = 1; this.openLargest = 0; this.heightScale = 1; this.focus = 0;
    this.structMat.uniforms.uFocus.value = 0;
    this.span = Math.max(w, h);
    this.composeWalls();
    for (const o of [this.structure, this.dust]) if (o) { o.geometry.dispose(); this.scene.remove(o); }
    this.structure = this.dust = undefined;
    // the surroundings take the board's own border colour
    const edge = borderColor(rgb, w, h);
    this.buildForest(w, h, { ...(LOOKS[spec.biome] ?? LOOKS.forest), edge }, edge);
    this.applyStoryHeight();
    this.rebuild(true);
    this.home(false);
  }

  private clearTerrain() {
    for (const o of this.tObjs) { o.geometry.dispose(); this.scene.remove(o); }
    this.tObjs = [];
    this.terrain = undefined;
  }

  private rebuildTerrain(intro: boolean) {
    const tr = this.terrain!;
    const sub = 2;
    const b = buildTerrain({ shape: tr.shape, color: this.color2!, sub, biome: tr.spec.biome, seed: tr.seed, crown: tr.spec.crown });
    for (const o of this.tObjs) { o.geometry.dispose(); this.scene.remove(o); }
    this.tObjs = [];
    if (this.points) { this.points.geometry.dispose(); this.scene.remove(this.points); this.points = undefined; }
    const geo = (p: PointBuffers) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(p.position, 3));
      g.setAttribute('aStart', new THREE.BufferAttribute(p.start, 3));
      g.setAttribute('color', new THREE.BufferAttribute(p.color, 3));
      g.setAttribute('aRand', new THREE.BufferAttribute(p.rand, 1));
      return g;
    };
    const add = (g: THREE.BufferGeometry, m: THREE.ShaderMaterial, order = 0) => {
      const o = new THREE.Points(g, m);
      o.frustumCulled = false;
      o.renderOrder = order;
      this.scene.add(o);
      this.tObjs.push(o);
    };
    add(geo(b.solid), this.mapMat);
    const cg = geo(b.canopy);
    // each crown bead carries its crown's centre and radius, so crowns open up over figures
    const crownAttr = new Float32Array(b.canopy.count * 4);
    for (let i = 0; i < b.canopy.count; i++) crownAttr.set(b.crowns.subarray(b.canopy.kind[i] * 4, b.canopy.kind[i] * 4 + 4), i * 4);
    cg.setAttribute('aCrown', new THREE.BufferAttribute(crownAttr, 4));
    add(cg, this.canopyMat);
    const lg = geo(b.liquid);
    lg.setAttribute('aKind', new THREE.BufferAttribute(b.liquid.kind, 1));
    add(lg, this.liquidMat, 2);
    const n = b.glow.length / 3;
    if (n) {
      const gg = new THREE.BufferGeometry();
      const r = new Float32Array(n);
      for (let i = 0; i < n; i++) r[i] = Math.random();
      gg.setAttribute('position', new THREE.BufferAttribute(b.glow, 3));
      gg.setAttribute('color', new THREE.BufferAttribute(b.glowColor, 3));
      gg.setAttribute('aRand', new THREE.BufferAttribute(r, 1));
      add(gg, this.sparkMat, 6);
    }
    const size = sub === 2 ? 0.8 : 1.45;
    this.mapMat.uniforms.uSize.value = size;
    this.canopyMat.uniforms.uSize.value = size;
    this.liquidMat.uniforms.uSize.value = size * 1.15;
    this.sparkMat.uniforms.uSize.value = this.square * 0.35;
    if (intro) { this.introStart = this.clock.getElapsedTime(); this.mapMat.uniforms.uIntro.value = 0; }
    this.lastRebuild = performance.now();
    this.rebuildPending = false;
  }

  /** height of the ground (or deck, or shallow bed) a figure stands on, in world units */
  private standY(x: number, z: number) {
    return this.terrain ? standAt(this.terrain.shape, x, z) * this.view.relief : 0;
  }

  /** where a ray from the camera through the pointer meets the terrain */
  private terrainHit(): THREE.Vector3 | null {
    const tr = this.terrain!;
    const ray = this.raycaster.ray;
    const hw = tr.shape.w / 2, hh = tr.shape.h / 2;
    // start where the ray enters the slab of possible heights
    const top = tr.shape.maxY * this.view.relief + 1, bottom = Math.min(0, tr.shape.minY * this.view.relief) - 1;
    if (Math.abs(ray.direction.y) < 1e-4) return null;
    let t0 = (top - ray.origin.y) / ray.direction.y, t1 = (bottom - ray.origin.y) / ray.direction.y;
    if (t0 > t1) [t0, t1] = [t1, t0];
    t0 = Math.max(0, t0);
    if (t1 < 0) return null;
    const p = new THREE.Vector3();
    const step = 0.5;
    let prev = t0;
    for (let t = t0; t <= t1 + step; t += step) {
      ray.at(t, p);
      if (Math.abs(p.x) <= hw && Math.abs(p.z) <= hh && p.y <= this.standY(p.x, p.z)) {
        // refine between the last point above and this one
        let a = prev, b = t;
        for (let k = 0; k < 8; k++) {
          const m = (a + b) / 2;
          ray.at(m, p);
          if (p.y <= this.standY(p.x, p.z)) b = m; else a = m;
        }
        ray.at(b, p);
        p.y = this.standY(p.x, p.z);
        return p;
      }
      prev = t;
    }
    return null;
  }

  /** open the tree crowns over every figure, so none hides under the canopy */
  private updateCanopyCuts() {
    const arr = this.canopyMat.uniforms.uFigs.value as THREE.Vector4[];
    let k = 0;
    for (const t of this.tokens.values()) {
      if (k >= MAX_FIGS) break;
      if (!t.group.visible) continue;
      arr[k++].set(t.data.x, t.data.z, t.worldSize * 0.6 + this.square * 0.5, 1);
    }
    for (; k < MAX_FIGS; k++) arr[k].w = 0;
  }

  private buildForest(w: number, h: number, look: ForestLook | undefined, edge: [number, number, number]) {
    this.envArgs = { w, h, look, edge };
    const kind = this.view.surround;
    const f = kind === 'default' ? buildForest(w, h, this.square, 7, look) : buildSurround(kind, w, h, this.square, 7, edge);
    // the snowfield gets a paler sky; everything else keeps the twilight
    HORIZON.copy(kind === 'snow' ? SNOW_SKY.horizon : HORIZON0);
    ZENITH.copy(kind === 'snow' ? SNOW_SKY.zenith : ZENITH0);
    this.renderer.setClearColor(HORIZON, 1);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(f.position, 3));
    g.setAttribute('color', new THREE.BufferAttribute(f.color, 3));
    g.setAttribute('aSize', new THREE.BufferAttribute(f.size, 1));
    g.setAttribute('aRand', new THREE.BufferAttribute(f.rand, 1));
    g.setAttribute('aAnchor', new THREE.BufferAttribute(f.anchor, 3));
    if (this.forest) { this.forest.geometry.dispose(); this.scene.remove(this.forest); }
    this.forest = new THREE.Points(g, this.forestMat);
    this.forest.frustumCulled = false;
    this.scene.add(this.forest);
    const u = this.forestMat.uniforms;
    u.uHalf.value.set(w / 2 + this.square * 4, h / 2 + this.square * 4);
    u.uFeather.value = this.square * 4;
    u.uFogDensity.value = 0.42 / Math.max(w, h);
  }

  /** re-run wall detection with new options, keeping the user's edits */
  reanalyze(opts: AnalyzeOptions) {
    if (!this.rgb1 || !this.grid) return;
    this.grid = analyze(this.rgb1, this.grid.w, this.grid.h, opts);
    this.composeWalls();
    this.rebuild(false);
  }

  get gridSize() { return this.grid ? { w: this.grid.w, h: this.grid.h } : null; }
  get wallEdits() { return this.edits; }
  get floorEdits() { return this.slabEdits; }
  get storyHeight() { return this.structMat.uniforms.uStoryH.value as number; }

  /** change the number of storeys (keeps edits) */
  setStories(n: number) {
    this.stories = Math.max(1, Math.min(6, n));
    for (const t of this.tokens.values()) if ((t.data.level ?? 0) >= this.stories) { t.data.level = this.stories - 1; t.sync(); }
    this.composeWalls();
    this.rebuild(false);
    this.setFocus(this.stories - 1);
  }

  setFocus(k: number) {
    this.focus = Math.max(0, Math.min(this.stories - 1, k));
    this.structMat.uniforms.uFocus.value = this.focus;
    this.structMat.uniforms.uGhost.value = this.hideAbove ? 0 : 0.07;
    this.updateTokenVisibility();
  }

  setHideAbove(on: boolean) { this.hideAbove = on; this.setFocus(this.focus); }

  resetWallEdits() {
    this.edits.fill(0);
    this.slabEdits.fill(0);
    this.composeWalls();
    this.rebuild(false);
    this.onWallsChanged?.();
  }

  private composeWalls() {
    const g = this.grid!;
    this.walls = new Uint8Array(g.w * g.h);
    for (let i = 0; i < this.walls.length; i++) {
      const e = this.edits[i];
      this.walls[i] = e === 1 ? 1 : e === 2 ? 0 : g.autoWalls[i];
    }
    // doorways separate rooms and bound the footprint like walls, but carry no wall themselves
    const barrier = new Uint8Array(this.walls.length);
    for (let i = 0; i < barrier.length; i++) barrier[i] = this.walls[i] || (g.doors[i] && this.edits[i] !== 2) ? 1 : 0;
    this.plan = planStories(barrier, g.w, g.h, this.stories, this.openLargest);
    for (let i = 0; i < barrier.length; i++) if (!this.walls[i]) this.plan.structural[i] = 0;
    if (this.stories > 1) {
      for (let i = 0; i < this.walls.length; i++) {
        const e = this.slabEdits[i];
        if (e === 1 && !this.walls[i]) this.plan.slab[i] = 1;
        else if (e === 2) this.plan.slab[i] = 0;
      }
    }
  }

  private rebuild(intro: boolean) {
    if (this.terrain) { this.rebuildTerrain(intro); return; }
    if (!this.grid || !this.color2 || !this.plan) return;
    const sub = 2;
    const f = buildFloor({ grid: this.grid, walls: this.walls, color: this.color2, sub });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(f.position.subarray(0, f.count * 3), 3));
    g.setAttribute('aStart', new THREE.BufferAttribute(f.start.subarray(0, f.count * 3), 3));
    g.setAttribute('color', new THREE.BufferAttribute(f.color.subarray(0, f.count * 3), 3));
    g.setAttribute('aRand', new THREE.BufferAttribute(f.rand.subarray(0, f.count), 1));
    if (this.points) { this.points.geometry.dispose(); this.scene.remove(this.points); }
    this.points = new THREE.Points(g, this.mapMat);
    this.points.frustumCulled = false;
    this.scene.add(this.points);
    this.mapMat.uniforms.uSize.value = sub === 2 ? 0.8 : 1.45;

    const b = buildStructure({ grid: this.grid, walls: this.walls, plan: this.plan, color: this.color2, sub, layers: WALL_LAYERS });
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.BufferAttribute(b.position.subarray(0, b.count * 3), 3));
    sg.setAttribute('aStart', new THREE.BufferAttribute(b.start.subarray(0, b.count * 3), 3));
    sg.setAttribute('color', new THREE.BufferAttribute(b.color.subarray(0, b.count * 3), 3));
    sg.setAttribute('aRand', new THREE.BufferAttribute(b.rand.subarray(0, b.count), 1));
    sg.setAttribute('aStory', new THREE.BufferAttribute(b.story.subarray(0, b.count), 1));
    sg.setAttribute('aKind', new THREE.BufferAttribute(b.kind.subarray(0, b.count), 1));
    if (this.structure) { this.structure.geometry.dispose(); this.scene.remove(this.structure); }
    this.structure = new THREE.Points(sg, this.structMat);
    this.structure.frustumCulled = false;
    this.structure.renderOrder = 1;
    this.scene.add(this.structure);
    this.structMat.uniforms.uSize.value = sub === 2 && this.stories < 3 ? 0.8 : 1.4;

    const dg = new THREE.BufferGeometry();
    const dn = b.dust.length / 3;
    const dr = new Float32Array(dn);
    for (let i = 0; i < dn; i++) dr[i] = Math.random();
    dg.setAttribute('position', new THREE.BufferAttribute(b.dust, 3));
    dg.setAttribute('aRand', new THREE.BufferAttribute(dr, 1));
    if (this.dust) { this.dust.geometry.dispose(); this.scene.remove(this.dust); }
    this.dust = new THREE.Points(dg, this.dustMat);
    this.dust.frustumCulled = false;
    this.dust.renderOrder = 6;
    this.scene.add(this.dust);

    if (intro) { this.introStart = this.clock.getElapsedTime(); this.mapMat.uniforms.uIntro.value = 0; }
    this.lastRebuild = performance.now();
    this.rebuildPending = false;
  }

  private scheduleRebuild() {
    if (this.rebuildPending) return;
    this.rebuildPending = true;
    const wait = Math.max(0, 90 - (performance.now() - this.lastRebuild));
    setTimeout(() => this.rebuild(false), wait);
  }

  setView(v: Partial<ViewSettings>) {
    const scaleChanged = v.figureScale !== undefined && v.figureScale !== this.view.figureScale;
    const envChanged = v.surround !== undefined && v.surround !== this.view.surround;
    Object.assign(this.view, v);
    if (!SURROUNDS.some((o) => o.id === this.view.surround)) this.view.surround = 'default';
    delete (this.view as { quality?: unknown }).quality; // the old dense-particles toggle, from saved views
    this.applyStoryHeight();
    this.mapMat.uniforms.uRelief.value = this.view.relief;
    this.canopyMat.uniforms.uCover.value = this.view.cover;
    if (this.terrain) for (const t of this.tokens.values()) t.sync();
    const op = this.view.opacity;
    const solid = op >= 0.99;
    if (this.structMat.transparent === solid) {
      this.structMat.transparent = !solid;
      this.structMat.depthWrite = solid;
      this.structMat.needsUpdate = true;
    }
    this.structMat.uniforms.uOpacity.value = solid ? 1 : op;
    // upper floors stay a little firmer than walls so storeys read, but never hide the rooms below
    this.structMat.uniforms.uSlabOpacity.value = solid ? 1 : Math.min(1, op * 1.3);
    // the light-brown wash fades out as walls approach solid
    this.structMat.uniforms.uTint.value = solid ? 0 : 1 - smooth(0.35, 0.95, op);
    this.labelLayer.style.display = this.view.labels ? '' : 'none';
    if (scaleChanged) this.respawnTokens();
    if (envChanged && this.envArgs) { const a = this.envArgs; this.buildForest(a.w, a.h, a.look, a.edge); }
  }

  private applyStoryHeight() {
    const h = Math.max(1, this.view.storySquares * this.square * this.heightScale);
    this.structMat.uniforms.uStoryH.value = h;
    for (const t of this.tokens.values()) { t.storyH = h; t.sync(); }
  }

  // ───────────────────────────── tokens ─────────────────────────────

  setTokens(list: TokenData[]) {
    for (const t of this.tokens.values()) this.removeTokenObj(t);
    this.tokens.clear();
    this.selected = null;
    this.select(null);
    list.forEach((d) => this.addTokenObj(d));
  }

  tokenList(): TokenData[] { return [...this.tokens.values()].map((t) => ({ ...t.data })); }

  addToken(d: TokenData) {
    const t = this.addTokenObj(d);
    this.select(t);
    this.onTokensChanged?.();
    return t;
  }

  /** put several figures on the board at once, selecting none of them */
  addTokens(list: TokenData[]) {
    list.forEach((d) => this.addTokenObj(d));
    this.onTokensChanged?.();
  }

  /**
   * Room for n figures side by side, facing the camera: the clear spot nearest the middle of
   * the view on the focused storey (no walls, water, trees or other figures in the way), or
   * failing that any spot on the board. Null if this storey has no floor to stand on.
   */
  freeRow(n: number): { x: number; z: number; rot: number; level: number }[] | null {
    const g = this.grid;
    if (!g) return null;
    const level = this.focus, gap = this.square * Math.max(1, this.view.figureScale) * 1.25;
    const dir = this.camera.position.clone().sub(this.controls.target).setY(0);
    if (dir.lengthSq() < 0.01) dir.set(0, 0, 1);
    dir.normalize();
    const rx = dir.z, rz = -dir.x, rot = Math.atan2(dir.x, dir.z);
    const half = ((n - 1) / 2) * gap, pad = this.square * 0.5;
    const others = [...this.tokens.values()].filter((t) => (t.data.level ?? 0) === level);
    const p = new THREE.Vector3();
    const stands = (x: number, z: number) => Math.abs(x) <= g.w / 2 - pad && Math.abs(z) <= g.h / 2 - pad && (level === 0 || this.slabAt(p.set(x, 0, z)));
    const clear = (x: number, z: number) => {
      const r = this.square * 0.35;
      for (const dx of [-r, 0, r]) for (const dz of [-r, 0, r]) {
        const i = Math.floor(z + dz + g.h / 2) * g.w + Math.floor(x + dx + g.w / 2);
        if (this.terrain) {
          const s = this.terrain.shape;
          if (!Number.isFinite(s.surf[i]) || Number.isFinite(s.liquid[i]) || s.crown[i] >= 0) return false;
        } else if (this.walls[i]) return false;
      }
      return others.every((t) => Math.hypot(t.data.x - x, t.data.z - z) >= (gap + t.worldSize) / 2);
    };
    const row = (cx: number, cz: number, strict: boolean) => {
      for (let i = 0; i < n; i++) { const o = i * gap - half; if (!stands(cx + rx * o, cz + rz * o)) return false; }
      // the whole line between them too, so a row never straddles a wall
      if (strict) for (let o = -half; o <= half + 0.01; o += this.square * 0.3) if (!clear(cx + rx * o, cz + rz * o)) return false;
      return true;
    };
    const c = this.controls.target;
    const x0 = Math.max(-g.w / 2, Math.min(g.w / 2, c.x)), z0 = Math.max(-g.h / 2, Math.min(g.h / 2, c.z));
    const reach = Math.hypot(g.w, g.h), step = this.square * 0.5;
    for (const strict of [true, false]) for (let r = 0; r <= reach; r += step) {
      const m = Math.max(1, Math.ceil((2 * Math.PI * r) / step));
      for (let k = 0; k < m; k++) {
        const a = (k / m) * Math.PI * 2, cx = x0 + Math.cos(a) * r, cz = z0 + Math.sin(a) * r;
        if (!row(cx, cz, strict)) continue;
        return Array.from({ length: n }, (_, i) => { const o = i * gap - half; return { x: cx + rx * o, z: cz + rz * o, rot, level }; });
      }
    }
    return null;
  }

  updateToken(id: string, patch: Partial<TokenData>) {
    const t = this.tokens.get(id);
    if (!t) return;
    Object.assign(t.data, patch);
    t.rebuild();
    this.updateLabel(t);
    this.onTokensChanged?.();
  }

  removeToken(id: string) {
    const t = this.tokens.get(id);
    if (!t) return;
    if (this.selected === t) this.select(null);
    this.removeTokenObj(t);
    this.tokens.delete(id);
    this.onTokensChanged?.();
  }

  selectById(id: string | null, focus = false) {
    const t = id ? this.tokens.get(id) ?? null : null;
    this.select(t);
    if (t && focus) {
      if ((t.data.level ?? 0) > this.focus) this.setFocus(t.data.level ?? 0);
      this.focusOn(new THREE.Vector3(t.data.x, t.group.position.y, t.data.z));
    }
  }

  get selectedId() { return this.selected?.data.id ?? null; }

  private addTokenObj(d: TokenData) {
    const t = new Token(d, this.square * this.view.figureScale, this.shared);
    t.storyH = this.storyHeight;
    if (this.terrain) t.ground = (x, z) => this.standY(x, z);
    t.sync();
    this.tokens.set(d.id, t);
    this.scene.add(t.group);
    const lab = document.createElement('div');
    lab.className = 'label';
    this.labelLayer.appendChild(lab);
    this.labels.set(d.id, lab);
    this.updateLabel(t);
    this.updateTokenVisibility();
    return t;
  }

  private updateTokenVisibility() {
    for (const t of this.tokens.values()) {
      const vis = (t.data.level ?? 0) <= this.focus;
      t.group.visible = vis;
      const lab = this.labels.get(t.data.id);
      if (lab) lab.dataset.hidden = vis ? '' : '1';
    }
    if (this.selected && !this.selected.group.visible) this.select(null);
    if (this.hovered && !this.hovered.group.visible) this.hideTrash();
  }

  private respawnTokens() {
    const list = this.tokenList();
    const sel = this.selectedId;
    for (const t of this.tokens.values()) this.removeTokenObj(t);
    this.tokens.clear();
    list.forEach((d) => this.addTokenObj(d));
    if (sel) this.selectById(sel);
  }

  private removeTokenObj(t: Token) {
    if (this.hovered === t) this.hideTrash();
    this.scene.remove(t.group);
    t.dispose();
    this.labels.get(t.data.id)?.remove();
    this.labels.delete(t.data.id);
  }

  private updateLabel(t: Token) {
    const lab = this.labels.get(t.data.id);
    if (!lab) return;
    lab.textContent = t.data.name;
    lab.dataset.side = t.data.allegiance;
    lab.style.borderColor = `${auraOf(t.data)}99`;
  }

  private select(t: Token | null) {
    if (this.selected) this.selected.setSelected(false);
    this.selected = t;
    if (t) t.setSelected(true);
    for (const [id, lab] of this.labels) lab.classList.toggle('sel', !!t && id === t.data.id);
    this.updateGizmo();
    this.onSelect?.(t ? { ...t.data } : null);
  }

  // ───────────────────────────── x / y / z moves ─────────────────────────────

  private updateGizmo() {
    const t = this.selected;
    if (t && this.mode !== 'walls' && t.group.visible) {
      this.syncAnchor();
      if (this.gizmo.object !== this.anchor) this.gizmo.attach(this.anchor);
    } else if (this.gizmo.object) this.gizmo.detach();
  }

  private syncAnchor() {
    const t = this.selected;
    if (!t) return;
    this.anchor.position.set(t.data.x, t.group.position.y + t.midY, t.data.z);
    this.anchor.rotation.set(0, t.data.rot, 0);
  }

  /** switch the gizmo between moving and turning the selected figure */
  setGizmoMode(m: 'translate' | 'rotate') {
    this.gizmoMode = m;
    this.gizmo.setMode(m);
    this.gizmo.showX = this.gizmo.showZ = m === 'translate';
    this.gizmo.setSize(m === 'rotate' ? 1.1 : 0.8);
  }

  /** highest a figure may be raised above its floor */
  maxElevation() { return this.terrain ? this.square * 12 : Math.max(2, this.stories) * this.storyHeight; }

  private anchorMoved() {
    const t = this.selected;
    if (!t || !this.grid) return;
    if (this.gizmoMode === 'rotate') {
      const e = new THREE.Euler().setFromQuaternion(this.anchor.quaternion, 'YXZ');
      t.data.rot = e.y;
      t.sync();
      this.onSelect?.({ ...t.data });
      return;
    }
    const g = this.grid, a = this.anchor.position;
    t.data.x = THREE.MathUtils.clamp(a.x, -g.w / 2, g.w / 2);
    t.data.z = THREE.MathUtils.clamp(a.z, -g.h / 2, g.h / 2);
    t.data.y = THREE.MathUtils.clamp(a.y - t.midY - t.baseY(), 0, this.maxElevation());
    t.sync();
    this.syncAnchor();
    this.onSelect?.({ ...t.data });
  }

  /** move the selected figure by whole squares (x east, y up, z south) */
  nudgeSelected(dx: number, dy: number, dz: number) {
    const t = this.selected;
    if (!t || !this.grid) return;
    const g = this.grid, s = this.square;
    t.data.x = THREE.MathUtils.clamp(t.data.x + dx * s, -g.w / 2, g.w / 2);
    t.data.z = THREE.MathUtils.clamp(t.data.z + dz * s, -g.h / 2, g.h / 2);
    t.data.y = THREE.MathUtils.clamp((t.data.y ?? 0) + dy * s, 0, this.maxElevation());
    t.sync();
    this.onTokensChanged?.();
    this.onSelect?.({ ...t.data });
  }

  /** hold an arrow key to pan the camera across the board */
  setPanKey(key: string, down: boolean) {
    if (down) { this.panKeys.add(key); this.camAnim = null; } else this.panKeys.delete(key);
  }
  clearPanKeys() { this.panKeys.clear(); }

  private panStep(dt: number) {
    const k = this.panKeys;
    const dx = (k.has('arrowright') ? 1 : 0) - (k.has('arrowleft') ? 1 : 0);
    const dz = (k.has('arrowup') ? 1 : 0) - (k.has('arrowdown') ? 1 : 0);
    if (!dx && !dz) return;
    const fwd = new THREE.Vector3().subVectors(this.controls.target, this.camera.position).setY(0);
    if (fwd.lengthSq() < 1e-6) fwd.set(0, 0, -1).applyQuaternion(this.camera.quaternion).setY(0);
    if (fwd.lengthSq() < 1e-6) fwd.set(0, 0, -1);
    fwd.normalize();
    const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
    // faster when zoomed out, so a press covers about the same share of the screen
    const speed = this.camera.position.distanceTo(this.controls.target) * 0.85 * dt;
    const move = right.multiplyScalar(dx * speed).addScaledVector(fwd, dz * speed);
    const lim = this.span * 0.8, t = this.controls.target;
    move.x = THREE.MathUtils.clamp(t.x + move.x, -lim, lim) - t.x;
    move.z = THREE.MathUtils.clamp(t.z + move.z, -lim, lim) - t.z;
    t.add(move);
    this.camera.position.add(move);
  }

  /** board size, for the x / y / z sliders */
  bounds() {
    return { w: this.grid?.w ?? 0, h: this.grid?.h ?? 0, square: this.square, maxY: this.maxElevation() };
  }

  // ───────────────────────────── hover trash ─────────────────────────────

  private setHover(t: Token | null) {
    if (t) {
      clearTimeout(this.trashTimer);
      this.hovered = t;
      this.trash.style.display = '';
      this.trash.dataset.side = t.data.allegiance;
      return;
    }
    if (!this.hovered) return;
    clearTimeout(this.trashTimer);
    // a short grace period, so the pointer can travel from the figure to the button
    this.trashTimer = window.setTimeout(() => { if (!this.trashHover) this.hideTrash(); }, 450);
  }

  private hideTrash() {
    clearTimeout(this.trashTimer);
    this.hovered = null;
    this.trash.style.display = 'none';
  }

  // ───────────────────────────── input ─────────────────────────────

  private setNdc(e: PointerEvent | MouseEvent) {
    const r = this.renderer.domElement.getBoundingClientRect();
    this.ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(this.ndc, this.camera);
  }

  private groundPoint(e: PointerEvent | MouseEvent, y = 0) {
    this.setNdc(e);
    this.ground.constant = -y;
    const p = new THREE.Vector3();
    return this.raycaster.ray.intersectPlane(this.ground, p) ? p : null;
  }

  private slabAt(p: THREE.Vector3) {
    const g = this.grid!;
    const x = Math.floor(p.x + g.w / 2), y = Math.floor(p.z + g.h / 2);
    if (x < 0 || y < 0 || x >= g.w || y >= g.h) return false;
    // allow a little slack so figures can stand right against walls
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      const xx = x + dx, yy = y + dy;
      if (xx >= 0 && yy >= 0 && xx < g.w && yy < g.h && this.plan!.slab[yy * g.w + xx]) return true;
    }
    return false;
  }

  /** height of the plane the brush paints on */
  private paintY() { return this.brush.target === 'floor' ? Math.max(1, this.focus) * this.storyHeight : 0; }

  private onBoard(p: THREE.Vector3) {
    if (!this.grid) return false;
    return Math.abs(p.x) <= this.grid.w / 2 && Math.abs(p.z) <= this.grid.h / 2;
  }

  private pickToken(e: PointerEvent | MouseEvent): Token | null {
    this.setNdc(e);
    const objs: THREE.Object3D[] = [];
    for (const t of this.tokens.values()) if (t.group.visible) objs.push(...t.pickables);
    const hit = this.raycaster.intersectObjects(objs, false)[0];
    if (!hit) return null;
    let o: THREE.Object3D | null = hit.object;
    while (o && !o.userData.token) o = o.parent;
    return (o?.userData.token as Token) ?? null;
  }

  private pointerDown(e: PointerEvent) {
    // the gizmo handles its own drags
    if (e.button === 0 && this.gizmo.object && this.gizmo.axis) return;
    this.down = { x: e.clientX, y: e.clientY, button: e.button };
    if (e.button !== 0) return;
    const t = this.mode !== 'walls' ? this.pickToken(e) : null;
    if (t) {
      const p = this.groundPoint(e, t.group.position.y - (t.data.y ?? 0));
      if (!p) return;
      this.select(t);
      this.drag = { token: t, offset: new THREE.Vector3(t.data.x - p.x, 0, t.data.z - p.z), moved: false };
      t.liftTarget = 1;
      this.controls.enabled = false;
      this.renderer.domElement.setPointerCapture(e.pointerId);
      return;
    }
    if (this.mode === 'walls' && this.grid) {
      this.painting = true;
      this.paintValue = this.brush.erase || e.shiftKey ? 2 : 1;
      this.controls.enabled = false;
      this.renderer.domElement.setPointerCapture(e.pointerId);
      this.paintAt(e);
    }
  }

  private pointerMove(e: PointerEvent) {
    if (this.drag) {
      const tk = this.drag.token;
      const p = this.terrain ? (this.setNdc(e), this.terrainHit()) : this.groundPoint(e, tk.group.position.y);
      if (p) {
        const g = this.grid!;
        this.drag.token.data.x = THREE.MathUtils.clamp(p.x + this.drag.offset.x, -g.w / 2, g.w / 2);
        this.drag.token.data.z = THREE.MathUtils.clamp(p.z + this.drag.offset.z, -g.h / 2, g.h / 2);
        this.drag.token.sync();
        this.drag.moved = true;
      }
      return;
    }
    if (this.painting) { this.paintAt(e); return; }
    if (this.gizmoDragging) return;
    this.setHover(this.mode !== 'walls' && !(e.buttons & 3) ? this.pickToken(e) : null);
    this.updateCursor(e);
  }

  private pointerUp(e: PointerEvent) {
    const down = this.down;
    this.down = null;
    if (this.drag) {
      this.drag.token.liftTarget = 0;
      const moved = this.drag.moved;
      this.drag = null;
      this.controls.enabled = true;
      if (moved) { this.onTokensChanged?.(); this.onSelect?.(this.selected ? { ...this.selected.data } : null); }
      return;
    }
    if (this.painting) {
      this.painting = false;
      this.controls.enabled = true;
      this.onWallsChanged?.();
      return;
    }
    // a click, not an orbit drag
    if (!down || down.button !== 0 || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) return;
    if (this.mode === 'place') {
      const level = this.focus;
      const p = this.terrain ? (this.setNdc(e), this.terrainHit()) : this.groundPoint(e, level * this.storyHeight);
      if (p && this.onBoard(p)) {
        if (level > 0 && !this.slabAt(p)) { this.onNoFloor?.(); return; }
        const d: TokenData = {
          id: uid(), name: this.placeTemplate.name ?? 'Figure',
          allegiance: this.placeTemplate.allegiance, size: this.placeTemplate.size,
          ...(this.placeTemplate.allegiance === 'other' ? { color: this.placeTemplate.color ?? 'green' } : {}),
          x: p.x, z: p.z, rot: Math.atan2(this.camera.position.x - p.x, this.camera.position.z - p.z), level,
        };
        this.onPlace?.(d);
      }
    } else if (this.mode === 'select') {
      this.select(null);
    }
  }

  private updateCursor(e: PointerEvent) {
    if (this.mode === 'select' || !this.grid) { this.cursor.visible = false; return; }
    let y = this.mode === 'walls' ? this.paintY() : this.focus * this.storyHeight;
    const p = this.terrain ? (this.setNdc(e), this.terrainHit()) : this.groundPoint(e, y);
    if (!p || !this.onBoard(p)) { this.cursor.visible = false; return; }
    if (this.terrain) y = p.y;
    this.cursor.visible = true;
    this.cursor.position.set(p.x, y + 0.3, p.z);
    if (this.mode === 'walls') {
      const r = this.brush.radius * 2 + 1;
      this.cursor.scale.set(r * 1.6, r * 1.6, 1);
      this.cursorMat.uniforms.uColor.value.set(this.brush.erase || e.shiftKey ? '#ff9b4a' : '#9fe8ff');
    } else {
      const s = this.square * this.view.figureScale * ({ tiny: 0.5, small: 0.8, medium: 1, large: 2, huge: 3 })[this.placeTemplate.size] * 1.5;
      this.cursor.scale.set(s, s, 1);
      this.cursorMat.uniforms.uColor.value.set(auraOf(this.placeTemplate));
    }
  }

  private paintAt(e: PointerEvent) {
    const g = this.grid!;
    const p = this.groundPoint(e, this.paintY());
    if (!p) return;
    this.updateCursor(e);
    const cx = Math.floor(p.x + g.w / 2), cy = Math.floor(p.z + g.h / 2);
    const r = this.brush.radius;
    const want = this.paintValue === 1 ? 1 : 0;
    let changed = false;
    for (let y = cy - r; y <= cy + r; y++) for (let x = cx - r; x <= cx + r; x++) {
      if (x < 0 || y < 0 || x >= g.w || y >= g.h) continue;
      if ((x - cx) ** 2 + (y - cy) ** 2 > r * r + 0.5) continue;
      const i = y * g.w + x;
      if (this.brush.target === 'floor') {
        if (this.slabEdits[i] !== this.paintValue) { this.slabEdits[i] = this.paintValue; changed = true; }
      } else {
        if (this.walls[i] !== want) changed = true;
        // record an edit only where it differs from detection, so detection updates still apply elsewhere
        this.edits[i] = g.autoWalls[i] === want ? 0 : this.paintValue;
        this.walls[i] = want;
      }
    }
    if (changed) {
      if (this.brush.target === 'floor' || this.stories > 1) this.composeWalls();
      this.scheduleRebuild();
    }
  }

  // ───────────────────────────── camera ─────────────────────────────

  home(animate = true) {
    const total = this.terrain ? Math.max(0, this.terrain.shape.maxY * this.view.relief) : this.stories * this.storyHeight;
    const k = 1 + total / this.span;            // back off for tall buildings
    const ty = total * 0.3;
    this.flyTo(new THREE.Vector3(0, this.span * 0.8 * k + ty, this.span * 0.85 * k), new THREE.Vector3(0, ty, this.span * 0.04), animate);
  }
  top(animate = true) {
    const total = this.terrain ? Math.max(0, this.terrain.shape.maxY * this.view.relief) : this.stories * this.storyHeight;
    this.flyTo(new THREE.Vector3(0, this.span * 1.28 + total, 0.01), new THREE.Vector3(0, 0, 0), animate);
  }
  low(animate = true) {
    const t = this.selected ? new THREE.Vector3(this.selected.data.x, this.selected.group.position.y, this.selected.data.z) : this.controls.target.clone().setY(this.focus * this.storyHeight);
    const dir = this.camera.position.clone().sub(this.controls.target).setY(0).normalize();
    if (dir.lengthSq() < 0.01) dir.set(0, 0, 1);
    const pos = t.clone().addScaledVector(dir, this.square * 9).setY(t.y + this.square * 3.2);
    this.flyTo(pos, t.clone().setY(t.y + this.square * 0.8), animate);
  }

  focusOn(p: THREE.Vector3) {
    const off = this.camera.position.clone().sub(this.controls.target);
    const len = Math.min(off.length(), this.square * 14);
    off.setLength(len);
    this.flyTo(p.clone().add(off), p.clone(), true);
  }

  private flyTo(pos: THREE.Vector3, target: THREE.Vector3, animate: boolean) {
    this.controls.minDistance = this.square * 1.5;
    this.controls.maxDistance = this.span * 2.5;
    if (!animate) {
      this.camera.position.copy(pos);
      this.controls.target.copy(target);
      this.controls.update();
      return;
    }
    this.camAnim = { from: this.camera.position.clone(), to: pos, tFrom: this.controls.target.clone(), tTo: target, t: 0 };
  }

  setAutoRotate(on: boolean) { this.controls.autoRotate = on; }

  setMode(m: Mode) {
    this.mode = m;
    this.cursor.visible = false;
    // in wall mode left paints, so let right-drag orbit instead of pan
    this.controls.mouseButtons.RIGHT = m === 'walls' ? THREE.MOUSE.ROTATE : THREE.MOUSE.PAN;
    if (m === 'walls') this.hideTrash();
    this.updateGizmo();
  }

  // ───────────────────────────── frame ─────────────────────────────

  private resize() {
    const w = this.host.clientWidth, h = this.host.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h);
    this.composer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    // css px per world unit at distance 1, so point sizes are in world units
    this.shared.uScale.value = h / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)));
  }

  private tick() {
    const dt = Math.min(this.clock.getDelta(), 0.05);
    const t = this.clock.getElapsedTime();
    this.shared.uTime.value = t;
    if (this.introStart >= 0) {
      const k = Math.min(1, (t - this.introStart) / 2.6);
      this.mapMat.uniforms.uIntro.value = k;
      const half = (this.grid?.h ?? 0) / 2;
      this.mapMat.uniforms.uScanZ.value = -half - 10 + (half * 2 + 20) * Math.min(1, (t - this.introStart) / 3.4);
      if (t - this.introStart > 3.4) { this.introStart = -1; this.mapMat.uniforms.uScanZ.value = -9999; }
    }
    if (this.camAnim) {
      const a = this.camAnim;
      a.t = Math.min(1, a.t + dt / 0.9);
      const e = a.t < 0.5 ? 4 * a.t ** 3 : 1 - (-2 * a.t + 2) ** 3 / 2;
      this.camera.position.lerpVectors(a.from, a.to, e);
      this.controls.target.lerpVectors(a.tFrom, a.tTo, e);
      if (a.t >= 1) this.camAnim = null;
    }
    this.panStep(dt);
    this.controls.update();
    this.forestMat.uniforms.uCam.value.copy(this.camera.position);
    for (const tok of this.tokens.values()) tok.tick(dt, t);
    if (this.terrain) this.updateCanopyCuts();
    if (this.selected && !this.gizmoDragging) this.syncAnchor();
    this.composer.render();
    this.placeLabels();
    this.placeTrash();
  }

  private placeTrash() {
    const w = this.host.clientWidth, h = this.host.clientHeight;
    const v = new THREE.Vector3();
    const hv = this.hovered;
    if (hv) {
      const s = hv.worldSize;
      v.set(hv.data.x, hv.group.position.y + s * 1.45 + hv.lift * this.square * 0.6, hv.data.z).project(this.camera);
      const lab = this.labels.get(hv.data.id);
      const lw = this.view.labels && lab && lab.style.display !== 'none' ? lab.offsetWidth / 2 + 4 : -10;
      this.trash.style.transform = `translate(${((v.x + 1) / 2) * w + lw}px, ${((1 - v.y) / 2) * h}px) translate(0, -100%)`;
    }
  }

  private placeLabels() {
    if (!this.view.labels) return;
    const w = this.host.clientWidth, h = this.host.clientHeight;
    const v = new THREE.Vector3();
    for (const tok of this.tokens.values()) {
      const lab = this.labels.get(tok.data.id);
      if (!lab) continue;
      const s = tok.worldSize;
      v.set(tok.data.x, tok.group.position.y + s * 1.45 + tok.lift * this.square * 0.6, tok.data.z).project(this.camera);
      const vis = tok.group.visible && v.z < 1 && Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.1;
      lab.style.display = vis && tok.data.name ? '' : 'none';
      if (vis) lab.style.transform = `translate(${((v.x + 1) / 2) * w}px, ${((1 - v.y) / 2) * h}px) translate(-50%, -100%)`;
    }
  }
}

function sample(img: HTMLImageElement, w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, w, h);
  return ctx.getImageData(0, 0, w, h).data;
}

export function uid() { return Math.random().toString(36).slice(2, 10); }

function smooth(a: number, b: number, x: number) { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); }
