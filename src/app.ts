import { MapScene, uid, type Mode } from './scene/MapScene';
import { auraOf, OTHER_COLORS, PLACEABLE, SCALE_MAX, SCALE_MIN, SIDE_LABEL, SIDES, type Allegiance, type OtherColor, type SizeClass, type TokenData } from './scene/tokens';
import type { AnalyzeOptions } from './map/analyze';
import { rle, store, unrle, type SceneFile } from './store';
import { storyConfig, storyLabels, type StoryConfig } from './data/stories';
import { WALLS } from './data/walls';
import { TERRAIN } from './data/terrain';
import { CLUSTERS } from './data/terrainClusters';
import { CATEGORIES } from './data/categories';
import { SURROUNDS, type Surround } from './scene/surround';

type MapCat = 'buildings' | 'terrain';
interface MapInfo { id: string; title: string; w: number; h: number; src?: string; cat?: MapCat }

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const BASE = import.meta.env.BASE_URL;

// palette silhouettes: a knight with sword and shield, a horned brute with an axe, a hooded wanderer with a staff
const ICONS: Partial<Record<Allegiance, string>> = {
  friendly: '<path d="M16 3.5a3.2 3.2 0 1 1 0 6.4 3.2 3.2 0 0 1 0-6.4ZM11.5 11h9l1.2 8.5h-2.2V29h-2.6v-7h-1.8v7h-2.6v-9.5H10.3Zm12.2-5.6 1.3.6-3.4 10.5-1.3-.5ZM6 12.5h4.6v6.5L8.3 21 6 19Z"/>',
  enemy: '<path d="M10 3l3.2 4.2h5.6L22 3l.6 5.2-2.2 2.6a4.4 4.4 0 0 1-8.8 0L9.4 8.2ZM8.5 12.5l7.5 1.6 7.5-1.6 2 7.5-3.5 1.2V29h-3.3v-6h-5.4v6H10v-7.8L6.5 20Zm18-7.5 1.6.4-1.4 10.6h2.6l-1 3.4h-2.8Z"/>',
  other: '<path d="M14.5 3c3.2 0 5.3 2.6 5.3 5.6V11.5H9.2V8.6C9.2 5.6 11.3 3 14.5 3ZM9 12.6h11l3 16.4H6ZM25.6 3.6a2.3 2.3 0 1 1 0 4.6 2.3 2.3 0 0 1 0-4.6ZM24.9 8.9h1.4V29h-1.4Z"/>',
};
const SIDE_NAME: Record<Allegiance, string> = { friendly: 'Friendly', enemy: 'Enemy', other: 'Other', townsfolk: 'Townsfolk' };

/** W A S D pan the camera, as the arrow keys do */
const WASD: Record<string, string> = { w: 'arrowup', a: 'arrowleft', s: 'arrowdown', d: 'arrowright' };

export class App {
  private scene: MapScene;
  private maps: MapInfo[] = [];
  private current: MapInfo | null = null;
  private wallOpts: AnalyzeOptions = {};
  private storyCfg: StoryConfig = storyConfig('');
  /** storey count the user picked for this map (undefined = the deduced default) */
  private storyOverride?: number;
  private placeSide: Allegiance = 'friendly';
  /** the colour new 'other' figures are placed in */
  private otherColor: OtherColor = 'green';
  /** the drawer's open subcategory, "category/sub"; none open until the user picks one */
  private openSub: string | null = null;
  private toastTimer = 0;
  private saveTimer = 0;

  constructor() {
    this.scene = new MapScene($('stage'));
    const v = store.view();
    this.scene.setView(v);
    this.syncViewInputs();

    this.scene.onSelect = (t) => this.showSelected(t);
    this.scene.onTokensChanged = () => { this.renderRoster(); this.renderStories(); this.saveTokensSoon(); };
    this.scene.onWallsChanged = () => this.saveWalls();
    this.scene.onPlace = (d) => {
      d.name = this.nextName(d.allegiance);
      this.scene.addToken(d);
    };
    this.scene.onNoFloor = () => this.toast('No floor here on this storey. Paint one with the Upper floor brush, or pick a lower storey');

    this.buildPalette();
    this.wire();
  }

  async start() {
    try {
      this.maps = await (await fetch(`${BASE}maps/maps.json`)).json();
    } catch {
      this.toast('Could not load the map list');
      return;
    }
    const hash = new URLSearchParams(location.hash.slice(1)).get('map');
    const pick = this.maps.find((m) => m.id === hash) ?? this.maps.find((m) => m.id === store.lastMap()) ?? this.maps.find((m) => m.id === 'tavern') ?? this.maps[0];
    this.renderMapGrid('');
    await this.openMap(pick);
  }

  // ───────────────────────────── maps ─────────────────────────────

  private async openMap(m: MapInfo) {
    if (this.current) this.flushSaves();
    $('loading').classList.remove('off');
    document.title = `${m.title} · PanGaia`;
    this.current = m;
    try {
      const img = await loadImage(m.src ?? `${BASE}maps/${m.id}.jpg`);
      await new Promise((r) => requestAnimationFrame(() => r(null)));
      const saved = store.walls(m.id);
      this.wallOpts = saved?.opts ?? {};
      const longSide = Math.max(img.naturalWidth, img.naturalHeight);
      const w = Math.round(img.naturalWidth * (288 / longSide)), h = Math.round(img.naturalHeight * (288 / longSide));
      const fits = saved && saved.w === w && saved.h === h;
      const edits = fits ? unrle(saved.edits, w * h) : null;
      const slab = fits && saved.slab ? unrle(saved.slab, w * h) : null;
      this.storyCfg = storyConfig(m.src ? '' : m.id);
      this.storyOverride = saved?.stories;
      const stories = this.storyOverride ?? this.storyCfg.stories;
      const spec = !m.src && m.cat === 'terrain' ? TERRAIN[m.id] : undefined;
      document.body.classList.toggle('terrain-map', !!spec);
      if (spec && this.scene.mode === 'walls') this.setMode('select');
      if (spec) this.scene.loadTerrain(img, spec, CLUSTERS[m.id] ?? [], hashSeed(m.id));
      else this.scene.loadImage(img, edits, slab, this.detectOpts(), { stories, openLargest: this.storyCfg.openLargest, heightScale: this.storyCfg.heightScale });
      this.syncWallSource();
      this.renderStories();
      this.scene.setTokens(store.tokens(m.id));
      this.renderRoster();
      this.renderStories();
      this.syncWallInputs();
      if (!m.src) { store.saveLastMap(m.id); history.replaceState(null, '', `#map=${m.id}`); }
    } catch {
      this.toast(`Could not load ${m.title}`);
    }
    document.querySelectorAll('.map-card').forEach((c) => c.classList.toggle('on', (c as HTMLElement).dataset.id === m.id));
    $('loading').classList.add('off');
  }

  /** the subcategories of each category, uploads first under Buildings */
  private groups() {
    const byId = new Map(this.maps.map((m) => [m.id, m]));
    const uploads = this.maps.filter((m) => m.src);
    return CATEGORIES.map((c) => ({
      ...c,
      subs: [
        ...(c.id === 'buildings' && uploads.length ? [{ id: 'uploads', label: 'Your uploads', list: uploads }] : []),
        ...c.subs.map((sub) => ({ id: sub.id, label: sub.label, list: sub.maps.map((id) => byId.get(id)).filter((m): m is MapInfo => !!m) })),
      ].filter((sub) => sub.list.length),
    }));
  }

  /**
   * The drawer: each category with its subcategories as small tabs. No maps show until a
   * tab is opened (click it again to close), or until a search finds matches in any of them.
   */
  private renderMapGrid(q: string) {
    const ql = q.trim().toLowerCase();
    const groups = this.groups();
    const cats = $('mapCats');
    cats.innerHTML = '';
    for (const c of groups) {
      const row = document.createElement('div');
      row.className = 'map-cat';
      const total = c.subs.reduce((n, sub) => n + sub.list.length, 0);
      row.innerHTML = `<h4>${c.label} <i>${total}</i></h4><div class="sub-tabs" role="tablist"></div>`;
      const tabs = row.querySelector('.sub-tabs')!;
      for (const sub of c.subs) {
        const key = `${c.id}/${sub.id}`;
        const b = document.createElement('button');
        b.className = 'sub-tab';
        b.setAttribute('role', 'tab');
        b.setAttribute('aria-selected', String(!ql && this.openSub === key));
        b.classList.toggle('on', !ql && this.openSub === key);
        // a dot marks the subcategory of the map in view
        b.classList.toggle('here', !!this.current && sub.list.some((m) => m.id === this.current!.id));
        b.innerHTML = `<span></span><i>${sub.list.length}</i>`;
        b.querySelector('span')!.textContent = sub.label;
        b.onclick = () => {
          this.openSub = this.openSub === key && !ql ? null : key;
          const search = $('mapSearch') as HTMLInputElement;
          search.value = '';
          this.renderMapGrid('');
        };
        tabs.appendChild(b);
      }
      cats.appendChild(row);
    }

    let list: MapInfo[] = [];
    if (ql) {
      list = this.maps.filter((m) => m.title.toLowerCase().includes(ql) || m.id.includes(ql));
    } else if (this.openSub) {
      const [cid, sid] = this.openSub.split('/');
      list = groups.find((c) => c.id === cid)?.subs.find((sub) => sub.id === sid)?.list ?? [];
    }
    const grid = $('mapGrid');
    grid.innerHTML = '';
    grid.hidden = !list.length && !ql;
    if (ql && !list.length) grid.innerHTML = '<p class="hint none">No maps match.</p>';
    for (const m of list) {
      const b = document.createElement('button');
      b.className = 'map-card' + (this.current?.id === m.id ? ' on' : '');
      b.dataset.id = m.id;
      b.innerHTML = `<img loading="lazy" alt="" src="${m.src ?? `${BASE}maps/${m.id}.thumb.jpg`}"><span></span>`;
      b.querySelector('span')!.textContent = m.title;
      b.onclick = () => { $('maps').hidden = true; void this.openMap(m); };
      grid.appendChild(b);
    }
  }

  // ───────────────────────────── figures ─────────────────────────────

  private buildPalette() {
    const box = $('kinds');
    const keys: Partial<Record<Allegiance, string>> = { friendly: 'F', enemy: 'X', other: 'O' };
    PLACEABLE.forEach((k) => {
      const b = document.createElement('button');
      b.className = `kind ${k}`;
      b.dataset.kind = k;
      b.title = `Place ${k === 'friendly' ? 'an ally' : k === 'enemy' ? 'an enemy' : 'someone else: a bystander, a third faction'} (${keys[k]})`;
      b.innerHTML = `<svg viewBox="0 0 32 32">${ICONS[k]}</svg>${SIDE_NAME[k]}`;
      b.onclick = () => this.pickKind(k);
      box.appendChild(b);
    });
    this.paintKinds();
    this.renderSwatches('placeColors', this.otherColor, (c) => {
      this.otherColor = c;
      this.scene.placeTemplate.color = c;
      this.paintKinds();
      this.pickKind('other');
    });
  }

  /** the palette's silhouettes take each side's colour (Other's as currently picked) */
  private paintKinds() {
    document.querySelectorAll<HTMLElement>('.kind').forEach((b) => {
      const k = b.dataset.kind as Allegiance;
      b.style.setProperty('--c', auraOf({ allegiance: k, color: this.otherColor }));
    });
  }

  /** a row of colour dots for 'other' figures */
  private renderSwatches(id: string, current: OtherColor, pick: (c: OtherColor) => void) {
    const box = $(id);
    box.innerHTML = '';
    for (const [c, { hex, label }] of Object.entries(OTHER_COLORS) as [OtherColor, { hex: string; label: string }][]) {
      const b = document.createElement('button');
      b.className = 'swatch' + (c === current ? ' on' : '');
      b.style.setProperty('--c', hex);
      b.title = label;
      b.setAttribute('aria-label', label);
      b.onclick = () => { box.querySelectorAll('.swatch').forEach((s) => s.classList.toggle('on', s === b)); pick(c); };
      box.appendChild(b);
    }
  }

  private pickKind(k: Allegiance) {
    this.placeSide = k;
    this.scene.placeTemplate.allegiance = k;
    this.scene.placeTemplate.color = this.otherColor;
    $('placeColorRow').hidden = k !== 'other';
    document.querySelectorAll('.kind').forEach((b) => b.classList.toggle('on', (b as HTMLElement).dataset.kind === k));
    this.setMode('place');
  }

  /** three villagers in a row, near the middle of the view */
  private addTownsfolk() {
    const spots = this.scene.freeRow(3);
    if (!spots) { this.toast('No floor on this storey for townsfolk to stand on. Pick a lower storey'); return; }
    const used = new Set(this.scene.tokenList().map((t) => t.name));
    let n = 1;
    this.scene.addTokens(spots.map((p) => {
      while (used.has(`Townsfolk ${n}`)) n++;
      return { ...p, id: crypto.randomUUID(), name: `Townsfolk ${n++}`, allegiance: 'townsfolk', size: 'medium' };
    }));
  }

  private nextName(side: Allegiance) {
    const base = SIDE_LABEL[side];
    const used = new Set(this.scene.tokenList().map((t) => t.name));
    for (let i = 1; ; i++) if (!used.has(`${base} ${i}`)) return `${base} ${i}`;
  }

  private showSelected(t: TokenData | null) {
    $('secSelected').hidden = !t;
    if (t) {
      ($('selName') as HTMLInputElement).value = t.name;
      ($('selSize') as HTMLSelectElement).value = t.size;
      this.setSeg('selSide', t.allegiance);
      $('selColorRow').hidden = t.allegiance !== 'other';
      $('selSide').querySelector<HTMLElement>('.other')!.style.setProperty('--c', auraOf({ allegiance: 'other', color: t.color }));
      this.renderSwatches('selColors', t.color ?? 'green', (c) => {
        const id = this.scene.selectedId;
        if (id) this.scene.updateToken(id, { color: c });
        $('selSide').querySelector<HTMLElement>('.other')!.style.setProperty('--c', OTHER_COLORS[c].hex);
      });
      this.showPosition(t);
    }
    this.renderRoster();
  }

  /** x / y / z sliders: x east, y height above the floor, z south; read out in feet */
  private showPosition(t: TokenData) {
    const b = this.scene.bounds();
    const ft = (v: number) => `${Math.round((v / b.square) * 5)} ft`;
    const set = (id: string, min: number, max: number, v: number, label: string) => {
      const el = $(id) as HTMLInputElement;
      el.min = String(min); el.max = String(max);
      if (document.activeElement !== el) el.value = String(v);
      $(`${id}o`).textContent = label;
    };
    set('selX', -b.w / 2, b.w / 2, t.x, ft(t.x + b.w / 2));
    set('selY', 0, b.maxY, t.y ?? 0, ft(t.y ?? 0));
    set('selZ', -b.h / 2, b.h / 2, t.z, ft(t.z + b.h / 2));
    const deg = Math.round(((((t.rot * 180) / Math.PI) % 360) + 360) % 360) % 360;
    set('selR', 0, 359, deg, `${deg}°`);
    const sc = t.scale ?? 1;
    set('selScale', Math.log2(SCALE_MIN), Math.log2(SCALE_MAX), Math.log2(sc), `${sc < 1 ? sc.toFixed(2) : sc.toFixed(1)}×`);
  }

  private renderRoster() {
    const ul = $('roster');
    const list = this.scene.tokenList();
    $('rosterCount').textContent = list.length ? `· ${list.length}` : '';
    ul.innerHTML = '';
    if (!list.length) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = 'No figures yet';
      ul.appendChild(li);
      return;
    }
    const order = SIDES;
    list.sort((a, b) => order.indexOf(a.allegiance) - order.indexOf(b.allegiance) || a.name.localeCompare(b.name));
    for (const t of list) {
      const li = document.createElement('li');
      if (t.id === this.scene.selectedId) li.className = 'on';
      li.innerHTML = `<span class="dot" style="background:${auraOf(t)};box-shadow:0 0 8px ${auraOf(t)}"></span><span class="nm"></span><button class="x" title="Remove">×</button>`;
      li.querySelector('.nm')!.textContent = t.name;
      li.onclick = () => this.scene.selectById(t.id, true);
      (li.querySelector('.x') as HTMLButtonElement).onclick = (e) => { e.stopPropagation(); this.scene.removeToken(t.id); };
      ul.appendChild(li);
    }
  }

  // ───────────────────────────── wiring ─────────────────────────────

  private wire() {
    $('mapsToggle').onclick = () => {
      const d = $('maps');
      d.hidden = !d.hidden;
      if (!d.hidden) { this.renderMapGrid(($('mapSearch') as HTMLInputElement).value); ($('mapSearch') as HTMLInputElement).focus(); }
    };
    $('mapSearch').oninput = (e) => this.renderMapGrid((e.target as HTMLInputElement).value);
    $('upload').onchange = (e) => {
      const f = (e.target as HTMLInputElement).files?.[0];
      if (!f) return;
      const url = URL.createObjectURL(f);
      const name = f.name.replace(/\.[^.]+$/, '');
      const m: MapInfo = { id: `custom-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, title: name, w: 0, h: 0, src: url };
      this.maps = [m, ...this.maps.filter((x) => x.id !== m.id)];
      this.renderMapGrid('');
      $('maps').hidden = true;
      void this.openMap(m);
    };

    document.querySelectorAll<HTMLButtonElement>('.modes button').forEach((b) => { b.onclick = () => this.setMode(b.dataset.mode as Mode); });
    $('uiToggle').onclick = () => this.toggleUi();
    $('camHome').onclick = () => this.scene.home();
    $('camTop').onclick = () => this.scene.top();
    $('camLow').onclick = () => this.scene.low();
    let spin = false;
    $('camSpin').onclick = () => { spin = !spin; this.scene.setAutoRotate(spin); $('camSpin').classList.toggle('on', spin); };

    // placement template
    $('placeSize').onchange = (e) => { this.scene.placeTemplate.size = (e.target as HTMLSelectElement).value as SizeClass; };

    // selected token
    const sel = () => this.scene.selectedId;
    $('selName').oninput = (e) => { const id = sel(); if (id) this.scene.updateToken(id, { name: (e.target as HTMLInputElement).value }); };
    this.segHandler('selSide', (v) => {
      const id = sel();
      if (!id) return;
      const t = this.scene.tokenList().find((x) => x.id === id);
      const side = v as Allegiance;
      // a figure turned 'other' keeps its colour, or starts green
      this.scene.updateToken(id, side === 'other' ? { allegiance: side, color: t?.color ?? 'green' } : { allegiance: side, color: undefined });
      const now = this.scene.tokenList().find((x) => x.id === id);
      if (now) this.showSelected(now);
    });
    $('selSize').onchange = (e) => { const id = sel(); if (id) this.scene.updateToken(id, { size: (e.target as HTMLSelectElement).value as SizeClass }); };
    for (const ax of ['x', 'y', 'z'] as const) {
      $(`sel${ax.toUpperCase()}`).oninput = (e) => {
        const id = sel();
        if (!id) return;
        this.scene.updateToken(id, { [ax]: Number((e.target as HTMLInputElement).value) });
        const t = this.scene.tokenList().find((x) => x.id === id);
        if (t) this.showPosition(t);
      };
    }
    $('selR').oninput = (e) => {
      const id = sel();
      if (!id) return;
      this.scene.updateToken(id, { rot: (Number((e.target as HTMLInputElement).value) * Math.PI) / 180 });
      const t = this.scene.tokenList().find((x) => x.id === id);
      if (t) this.showPosition(t);
    };
    // log scale, so 0.25× to 4× has 1× in the middle
    $('selScale').oninput = (e) => {
      const id = sel();
      if (!id) return;
      this.scene.updateToken(id, { scale: Math.round(2 ** Number((e.target as HTMLInputElement).value) * 100) / 100 });
      const t = this.scene.tokenList().find((x) => x.id === id);
      if (t) this.showPosition(t);
    };
    $('selScale').ondblclick = () => {
      const id = sel();
      if (!id) return;
      this.scene.updateToken(id, { scale: 1 });
      const t = this.scene.tokenList().find((x) => x.id === id);
      if (t) this.showPosition(t);
    };
    this.segHandler('gizmoMode', (v) => this.setGizmoMode(v as 'translate' | 'rotate'), 'gizmo');
    $('selRotL').onclick = () => this.rotateSelected(Math.PI / 4);
    $('selRotR').onclick = () => this.rotateSelected(-Math.PI / 4);
    $('selDup').onclick = () => this.duplicateSelected();
    $('selDel').onclick = () => { const id = sel(); if (id) this.scene.removeToken(id); };

    // walls
    this.segHandler('brushMode', (v) => { this.scene.brush.erase = v === 'erase'; }, 'brush');
    this.segHandler('brushTarget', (v) => {
      this.scene.brush.target = v as 'walls' | 'floor';
      if (v === 'floor' && this.scene.stories < 2) this.toast('This map has one storey. Add one in the Stories panel first');
      else if (v === 'floor' && this.scene.focus === 0) { this.scene.setFocus(1); this.renderStories(); }
    }, 'target');

    // stories
    $('storyMinus').onclick = () => this.changeStories(-1);
    $('storyPlus').onclick = () => this.changeStories(1);
    $('hideAbove').onchange = (e) => { this.scene.setHideAbove((e.target as HTMLInputElement).checked); };
    $('brushSize').oninput = (e) => { this.scene.brush.radius = Number((e.target as HTMLInputElement).value); };
    let tolTimer = 0;
    $('wallTol').oninput = (e) => {
      this.wallOpts.wallTolerance = Number((e.target as HTMLInputElement).value);
      clearTimeout(tolTimer);
      tolTimer = window.setTimeout(() => { this.scene.reanalyze(this.detectOpts()); this.saveWalls(); }, 120);
    };
    $('polarity').onchange = (e) => {
      const v = (e.target as HTMLSelectElement).value;
      this.wallOpts.polarity = v ? (v as 'light' | 'dark') : undefined;
      this.scene.reanalyze(this.detectOpts());
      this.saveWalls();
    };
    $('wallReset').onclick = () => {
      this.wallOpts = {};
      this.syncWallInputs();
      this.scene.reanalyze(this.detectOpts());
      this.scene.resetWallEdits();
      this.toast(WALLS[this.current?.id ?? ''] && !this.current?.src ? 'Walls reset to the traced plan' : 'Walls reset to automatic detection');
    };

    // view
    const view = (id: string, key: 'storySquares' | 'opacity' | 'figureScale' | 'relief' | 'cover') => {
      $(id).oninput = (e) => { this.scene.setView({ [key]: Number((e.target as HTMLInputElement).value) }); store.saveView(this.scene.view); };
    };
    view('storyH', 'storySquares'); view('opacity', 'opacity'); view('figScale', 'figureScale'); view('relief', 'relief'); view('cover', 'cover');
    $('labels').onchange = (e) => { this.scene.setView({ labels: (e.target as HTMLInputElement).checked }); store.saveView(this.scene.view); };
    const env = $('surround') as HTMLSelectElement;
    env.innerHTML = SURROUNDS.map((o) => `<option value="${o.id}">${o.label}</option>`).join('');
    env.value = this.scene.view.surround;
    env.onchange = () => { this.scene.setView({ surround: env.value as Surround }); store.saveView(this.scene.view); env.blur(); };

    $('addTownsfolk').onclick = (e) => { this.addTownsfolk(); (e.currentTarget as HTMLElement).blur(); };

    // roster
    $('clearAll').onclick = () => {
      if (!this.scene.tokenList().length) return;
      this.scene.setTokens([]);
      this.renderRoster();
      this.saveTokensSoon();
      this.toast('Board cleared');
    };
    $('exportScene').onclick = () => this.exportScene();
    $('importScene').onchange = (e) => {
      const f = (e.target as HTMLInputElement).files?.[0];
      if (f) void this.importScene(f);
      (e.target as HTMLInputElement).value = '';
    };

    window.addEventListener('keydown', (e) => this.key(e));
    window.addEventListener('keyup', (e) => {
      const k = e.key.toLowerCase();
      if (k.startsWith('arrow')) this.scene.setPanKey(k, false);
      else if (WASD[k]) this.scene.setPanKey(WASD[k], false);
    });
    window.addEventListener('blur', () => this.scene.clearPanKeys());
    window.addEventListener('beforeunload', () => this.flushSaves());
    window.addEventListener('hashchange', () => {
      const id = new URLSearchParams(location.hash.slice(1)).get('map');
      const m = this.maps.find((x) => x.id === id);
      if (m && m.id !== this.current?.id) void this.openMap(m);
    });
  }

  private key(e: KeyboardEvent) {
    const tag = (e.target as HTMLElement).tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
    const id = this.scene.selectedId;
    // W A S D pan like the arrow keys
    const wasd = WASD[e.key.toLowerCase()];
    if (wasd && !e.metaKey && !e.ctrlKey && !e.altKey) { this.scene.setPanKey(wasd, true); e.preventDefault(); return; }
    switch (e.key.toLowerCase()) {
      case 'v': this.setMode('select'); break;
      case 'p': this.pickKind(this.placeSide); break;
      case 'f': this.pickKind('friendly'); break;
      case 'x': this.pickKind('enemy'); break;
      case 'o': this.pickKind('other'); break;
      case 'b': if (!this.scene.isTerrain) this.setMode('walls'); break;
      case 'm': $('mapsToggle').click(); break;
      case 'u': this.toggleUi(); break;
      case 'h': this.scene.home(); break;
      case 't': this.scene.top(); break;
      case 'e': this.scene.low(); break;
      case 'q': this.rotateSelected((e.shiftKey ? 1 : 3) * Math.PI / 12); break;
      case 'r': this.rotateSelected((e.shiftKey ? -1 : -3) * Math.PI / 12); break;
      case 'g': this.setGizmoMode(this.scene.gizmoMode === 'rotate' ? 'translate' : 'rotate'); break;
      case 'c': if (!e.metaKey && !e.ctrlKey) this.duplicateSelected(); break;
      case '[': case 'pagedown': this.scene.setFocus(this.scene.focus - 1); this.renderStories(); break;
      case ']': case 'pageup': this.scene.setFocus(this.scene.focus + 1); this.renderStories(); break;
      case '1': case '2': case '3': case '4': case '5': case '6': this.scene.setFocus(Number(e.key) - 1); this.renderStories(); break;
      // arrows pan the camera; Shift+arrows move the selected figure a square, Alt+↑/↓ raise or lower it
      case 'arrowleft': case 'arrowright': case 'arrowup': case 'arrowdown': {
        e.preventDefault();
        const k = e.key.toLowerCase();
        if (id && (e.shiftKey || e.altKey)) {
          if (e.repeat && e.altKey) break;
          const dx = k === 'arrowleft' ? -1 : k === 'arrowright' ? 1 : 0;
          const v = k === 'arrowup' ? 1 : k === 'arrowdown' ? -1 : 0;
          if (e.altKey) this.scene.nudgeSelected(0, v, 0);
          else this.scene.nudgeSelected(dx, 0, -v);
        } else this.scene.setPanKey(k, true);
        break;
      }
      case 'delete': case 'backspace': if (id) { this.scene.removeToken(id); e.preventDefault(); } break;
      case 'escape':
        if (!$('maps').hidden) $('maps').hidden = true;
        else if (this.scene.mode !== 'select') this.setMode('select');
        else this.scene.selectById(null);
        break;
    }
  }

  private setMode(m: Mode) {
    this.scene.setMode(m);
    document.querySelectorAll<HTMLButtonElement>('.modes button').forEach((b) => b.classList.toggle('on', b.dataset.mode === m));
    $('secWalls').hidden = m !== 'walls';
    if (m !== 'place') document.querySelectorAll('.kind').forEach((b) => b.classList.remove('on'));
    else document.querySelectorAll('.kind').forEach((b) => b.classList.toggle('on', (b as HTMLElement).dataset.kind === this.placeSide));
    $('placeHint').textContent = m === 'place'
      ? 'Click the map to place. Press Esc or V when done.'
      : 'Pick Friendly (F), Enemy (X) or Other (O), then click the map. Drag figures to move them.';
  }

  /**
   * Hide or show every panel, leaving just the scene, figure names and the eye button. Either
   * way, put down whatever figure is selected or being placed (its panel, ring and gizmo).
   */
  private toggleUi() {
    if (this.scene.mode === 'place') this.setMode('select');
    this.scene.selectById(null);
    const hidden = document.body.classList.toggle('ui-hidden');
    const b = $('uiToggle');
    b.title = hidden ? 'Show the interface (U)' : 'Hide the interface (U)';
    b.setAttribute('aria-label', hidden ? 'Show the interface' : 'Hide the interface');
    b.setAttribute('aria-pressed', String(hidden));
  }

  private setGizmoMode(m: 'translate' | 'rotate') {
    this.scene.setGizmoMode(m);
    this.setSeg('gizmoMode', m, 'gizmo');
  }

  private rotateSelected(a: number) {
    const id = this.scene.selectedId;
    const t = this.scene.tokenList().find((x) => x.id === id);
    if (!t) return;
    this.scene.updateToken(t.id, { rot: t.rot + a });
    this.showPosition({ ...t, rot: t.rot + a });
  }

  private duplicateSelected() {
    const id = this.scene.selectedId;
    const t = this.scene.tokenList().find((x) => x.id === id);
    if (!t) return;
    const off = this.scene.square * 1.1;
    this.scene.addToken({ ...t, id: uid(), name: this.nextName(t.allegiance), x: t.x + off, z: t.z });
  }

  private setSeg(id: string, v: string, attr = 'side') {
    $(id).querySelectorAll<HTMLButtonElement>('button').forEach((b) => b.classList.toggle('on', b.dataset[attr] === v));
  }

  private segHandler(id: string, fn: (v: string) => void, attr = 'side') {
    $(id).querySelectorAll<HTMLButtonElement>('button').forEach((b) => {
      b.onclick = () => { this.setSeg(id, b.dataset[attr]!, attr); fn(b.dataset[attr]!); };
    });
  }

  private syncViewInputs() {
    const v = this.scene.view;
    ($('storyH') as HTMLInputElement).value = String(v.storySquares);
    ($('opacity') as HTMLInputElement).value = String(v.opacity);
    ($('figScale') as HTMLInputElement).value = String(v.figureScale);
    ($('relief') as HTMLInputElement).value = String(v.relief);
    ($('cover') as HTMLInputElement).value = String(v.cover);
    ($('labels') as HTMLInputElement).checked = v.labels;
    ($('surround') as HTMLSelectElement).value = v.surround;
  }

  private syncWallInputs() {
    ($('wallTol') as HTMLInputElement).value = String(this.wallOpts.wallTolerance ?? 1);
    ($('polarity') as HTMLSelectElement).value = this.wallOpts.polarity ?? '';
  }

  // ───────────────────────────── persistence ─────────────────────────────

  private saveTokensSoon() {
    clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => this.flushSaves(), 250);
  }

  private flushSaves() {
    clearTimeout(this.saveTimer);
    if (this.current) store.saveTokens(this.current.id, this.scene.tokenList());
  }

  /** bundled maps use their hand-traced walls; uploads use automatic detection */
  private detectOpts(): AnalyzeOptions {
    const tr = this.current && !this.current.src ? WALLS[this.current.id] : undefined;
    if (tr) return { lines: tr.lines, thickness: tr.t, doors: tr.doors };
    return { ...this.wallOpts, clear: this.storyCfg.clear };
  }

  private syncWallSource() {
    const traced = !!(this.current && !this.current.src && WALLS[this.current.id]);
    $('secWalls').classList.toggle('traced', traced);
    $('wallSource').textContent = traced
      ? 'Walls on this map are traced from the art. Paint to add or remove walls.'
      : 'Walls are detected automatically from the art. Tune detection below, then paint to fix the rest.';
  }

  private wallState() {
    const g = this.scene.gridSize!;
    return {
      edits: rle(this.scene.wallEdits), slab: rle(this.scene.floorEdits), stories: this.storyOverride,
      opts: this.wallOpts, w: g.w, h: g.h,
    };
  }

  private changeStories(d: number) {
    const n = Math.max(1, Math.min(6, this.scene.stories + d));
    if (n === this.scene.stories) return;
    this.storyOverride = n === this.storyCfg.stories ? undefined : n;
    this.scene.setStories(n);
    this.renderStories();
    this.saveWalls();
    this.saveTokensSoon();
  }

  private renderStories() {
    const n = this.scene.stories;
    const labels = storyLabels(this.storyCfg, n);
    const box = $('storyList');
    box.innerHTML = '';
    const counts = new Array(n).fill(0);
    for (const t of this.scene.tokenList()) counts[Math.min(n - 1, t.level ?? 0)]++;
    for (let k = n - 1; k >= 0; k--) {
      const b = document.createElement('button');
      b.className = 'story' + (k === this.scene.focus ? ' on' : k > this.scene.focus ? ' ghost' : '');
      b.title = k === 0 ? 'Show the ground floor only' : `Show up to this storey; figures are placed here (${k + 1})`;
      b.innerHTML = `<b>${k + 1}</b><span></span><span class="n">${counts[k] ? counts[k] + ' fig' : ''}</span>`;
      (b.children[1] as HTMLElement).textContent = labels[k];
      b.onclick = () => { this.scene.setFocus(k); this.renderStories(); };
      box.appendChild(b);
    }
    $('storyCount').textContent = `${n} ${n === 1 ? 'storey' : 'storeys'}`;
    $('storyWhy').textContent = this.storyOverride !== undefined ? 'Storey count set by you.' : this.storyCfg.why;
  }

  private saveWalls() {
    const g = this.scene.gridSize;
    if (!this.current || !g) return;
    store.saveWalls(this.current.id, this.wallState());
  }

  private exportScene() {
    if (!this.current) return;
    const g = this.scene.gridSize;
    const file: SceneFile = {
      app: 'dnd3d', version: 1, map: this.current.id, tokens: this.scene.tokenList(),
      walls: g ? this.wallState() : null,
    };
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(file)], { type: 'application/json' }));
    a.download = `${this.current.id}.dnd3d.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  private async importScene(f: File) {
    try {
      const data = JSON.parse(await f.text()) as SceneFile;
      if (data.app !== 'dnd3d' || !Array.isArray(data.tokens)) throw new Error('not a scene');
      const m = this.maps.find((x) => x.id === data.map);
      if (!m) { this.toast(`Scene is for a map that isn't loaded (${data.map})`); return; }
      store.saveTokens(m.id, data.tokens);
      if (data.walls) store.saveWalls(m.id, data.walls);
      this.current = null; // skip saving the outgoing board over the import
      await this.openMap(m);
      this.toast(`Loaded ${data.tokens.length} figures`);
    } catch {
      this.toast('That file is not a PanGaia scene');
    }
  }

  private toast(msg: string) {
    const t = $('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => t.classList.remove('show'), 2400);
  }
}

function loadImage(src: string) {
  return new Promise<HTMLImageElement>((res, rej) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = rej;
    img.src = src;
  });
}

/** a stable per-map seed, so a map's trees and hills come out the same every visit */
function hashSeed(id: string) {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return (h >>> 0) % 100000;
}
