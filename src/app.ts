import { MapScene, uid, type Mode } from './scene/MapScene';
import { AURA, KIND_INFO, type Allegiance, type FigureKind, type SizeClass, type TokenData } from './scene/tokens';
import type { AnalyzeOptions } from './map/analyze';
import { rle, store, unrle, type SceneFile } from './store';
import { storyConfig, storyLabels, type StoryConfig } from './data/stories';
import { WALLS } from './data/walls';

interface MapInfo { id: string; title: string; w: number; h: number; src?: string }

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const BASE = import.meta.env.BASE_URL;

// tiny silhouettes for the palette
const ICONS: Record<FigureKind, string> = {
  hero: '<path d="M16 4a3 3 0 1 1 0 6 3 3 0 0 1 0-6Zm-4 8h8l1 9h-2v7h-6v-7h-2Zm11-6 1 1-3 9-1-1Z"/>',
  caster: '<path d="M16 2l4 7h-8Zm0 8a2.6 2.6 0 1 1 0 5.2A2.6 2.6 0 0 1 16 10Zm-3 6h6l3 12H10Zm11-11h1.4v23H24Z"/>',
  npc: '<path d="M10 9h12v1.6H10Zm3-3h6v3h-6Zm3 5.5a2.7 2.7 0 1 1 0 5.4 2.7 2.7 0 0 1 0-5.4ZM12 18h8l2 10H10Z"/>',
  monster: '<path d="M11 5l3 4h4l3-4v6a4 4 0 0 1-10 0Zm-3 9 8 2 8-2 1 6-4 1v7h-3v-5h-4v5h-3v-7l-4-1Z"/>',
  beast: '<path d="M5 14h14c3 0 5-3 8-3v4l-3 2v9h-3v-6H11v6H8v-7l-3-2Z"/>',
  undead: '<path d="M16 4a4 4 0 0 1 4 4v3h-8V8a4 4 0 0 1 4-4Zm-2 4v2h1V8Zm3 0v2h1V8Zm-4 5h6v2h-6Zm0 3h6v2h-6Zm1 3h4l1 9h-2l-1-6-1 6h-2Z"/>',
};

export class App {
  private scene: MapScene;
  private maps: MapInfo[] = [];
  private current: MapInfo | null = null;
  private wallOpts: AnalyzeOptions = {};
  private storyCfg: StoryConfig = storyConfig('');
  /** storey count the user picked for this map (undefined = the deduced default) */
  private storyOverride?: number;
  private placeKind: FigureKind = 'hero';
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
      d.name = this.nextName(d.kind);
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
    this.renderMapGrid('');
    const hash = new URLSearchParams(location.hash.slice(1)).get('map');
    const pick = this.maps.find((m) => m.id === hash) ?? this.maps.find((m) => m.id === store.lastMap()) ?? this.maps.find((m) => m.id === 'tavern') ?? this.maps[0];
    await this.openMap(pick);
  }

  // ───────────────────────────── maps ─────────────────────────────

  private async openMap(m: MapInfo) {
    if (this.current) this.flushSaves();
    $('loading').classList.remove('off');
    $('mapTitle').textContent = m.title;
    document.title = `${m.title} · DND3D`;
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
      this.scene.loadImage(img, edits, slab, this.detectOpts(), { stories, openLargest: this.storyCfg.openLargest, heightScale: this.storyCfg.heightScale });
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

  private renderMapGrid(q: string) {
    const grid = $('mapGrid');
    grid.innerHTML = '';
    const ql = q.trim().toLowerCase();
    for (const m of this.maps) {
      if (ql && !m.title.toLowerCase().includes(ql) && !m.id.includes(ql)) continue;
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
    (Object.keys(KIND_INFO) as FigureKind[]).forEach((k) => {
      const info = KIND_INFO[k];
      const b = document.createElement('button');
      b.className = 'kind';
      b.dataset.kind = k;
      b.title = `Place a ${info.label.toLowerCase()}`;
      b.innerHTML = `<svg viewBox="0 0 32 32" fill="${AURA[info.allegiance]}">${ICONS[k]}</svg>${info.label}`;
      b.onclick = () => this.pickKind(k);
      box.appendChild(b);
    });
  }

  private pickKind(k: FigureKind) {
    this.placeKind = k;
    const info = KIND_INFO[k];
    this.scene.placeTemplate = { kind: k, allegiance: info.allegiance, size: info.size, color: info.color };
    document.querySelectorAll('.kind').forEach((b) => b.classList.toggle('on', (b as HTMLElement).dataset.kind === k));
    this.setSeg('placeSide', info.allegiance);
    ($('placeSize') as HTMLSelectElement).value = info.size;
    this.setMode('place');
  }

  private nextName(kind: FigureKind) {
    const base = KIND_INFO[kind].label;
    const used = new Set(this.scene.tokenList().map((t) => t.name));
    for (let i = 1; ; i++) if (!used.has(`${base} ${i}`)) return `${base} ${i}`;
  }

  private showSelected(t: TokenData | null) {
    $('secSelected').hidden = !t;
    if (t) {
      ($('selName') as HTMLInputElement).value = t.name;
      ($('selSize') as HTMLSelectElement).value = t.size;
      ($('selColor') as HTMLInputElement).value = t.color;
      this.setSeg('selSide', t.allegiance);
    }
    this.renderRoster();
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
    const order: Allegiance[] = ['friendly', 'neutral', 'enemy'];
    list.sort((a, b) => order.indexOf(a.allegiance) - order.indexOf(b.allegiance) || a.name.localeCompare(b.name));
    for (const t of list) {
      const li = document.createElement('li');
      if (t.id === this.scene.selectedId) li.className = 'on';
      li.innerHTML = `<span class="dot" style="background:${AURA[t.allegiance]};box-shadow:0 0 8px ${AURA[t.allegiance]}"></span><span class="nm"></span><button class="x" title="Remove">×</button>`;
      li.querySelector('.nm')!.textContent = t.name;
      li.onclick = () => this.scene.selectById(t.id, true);
      (li.querySelector('.x') as HTMLButtonElement).onclick = (e) => { e.stopPropagation(); this.scene.removeToken(t.id); };
      ul.appendChild(li);
    }
  }

  // ───────────────────────────── wiring ─────────────────────────────

  private wire() {
    $('mapsToggle').onclick = () => { const d = $('maps'); d.hidden = !d.hidden; if (!d.hidden) ($('mapSearch') as HTMLInputElement).focus(); };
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
    $('camHome').onclick = () => this.scene.home();
    $('camTop').onclick = () => this.scene.top();
    $('camLow').onclick = () => this.scene.low();
    let spin = false;
    $('camSpin').onclick = () => { spin = !spin; this.scene.setAutoRotate(spin); $('camSpin').classList.toggle('on', spin); };

    // placement template
    this.segHandler('placeSide', (v) => { this.scene.placeTemplate.allegiance = v as Allegiance; });
    $('placeSize').onchange = (e) => { this.scene.placeTemplate.size = (e.target as HTMLSelectElement).value as SizeClass; };

    // selected token
    const sel = () => this.scene.selectedId;
    $('selName').oninput = (e) => { const id = sel(); if (id) this.scene.updateToken(id, { name: (e.target as HTMLInputElement).value }); };
    this.segHandler('selSide', (v) => { const id = sel(); if (id) this.scene.updateToken(id, { allegiance: v as Allegiance }); });
    $('selSize').onchange = (e) => { const id = sel(); if (id) this.scene.updateToken(id, { size: (e.target as HTMLSelectElement).value as SizeClass }); };
    $('selColor').oninput = (e) => { const id = sel(); if (id) this.scene.updateToken(id, { color: (e.target as HTMLInputElement).value }); };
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
    const view = (id: string, key: 'storySquares' | 'opacity' | 'figureScale' | 'relief') => {
      $(id).oninput = (e) => { this.scene.setView({ [key]: Number((e.target as HTMLInputElement).value) }); store.saveView(this.scene.view); };
    };
    view('storyH', 'storySquares'); view('opacity', 'opacity'); view('figScale', 'figureScale'); view('relief', 'relief');
    $('labels').onchange = (e) => { this.scene.setView({ labels: (e.target as HTMLInputElement).checked }); store.saveView(this.scene.view); };
    $('hiq').onchange = (e) => { this.scene.setView({ quality: (e.target as HTMLInputElement).checked ? 'high' : 'low' }); store.saveView(this.scene.view); };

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
    switch (e.key.toLowerCase()) {
      case 'v': this.setMode('select'); break;
      case 'p': this.pickKind(this.placeKind); break;
      case 'w': this.setMode('walls'); break;
      case 'm': $('mapsToggle').click(); break;
      case 'h': this.scene.home(); break;
      case 't': this.scene.top(); break;
      case 'e': this.scene.low(); break;
      case 'q': this.rotateSelected(Math.PI / 4); break;
      case 'r': this.rotateSelected(-Math.PI / 4); break;
      case 'd': this.duplicateSelected(); break;
      case '[': case 'pagedown': this.scene.setFocus(this.scene.focus - 1); this.renderStories(); break;
      case ']': case 'pageup': this.scene.setFocus(this.scene.focus + 1); this.renderStories(); break;
      case '1': case '2': case '3': case '4': case '5': case '6': this.scene.setFocus(Number(e.key) - 1); this.renderStories(); break;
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
    else document.querySelectorAll('.kind').forEach((b) => b.classList.toggle('on', (b as HTMLElement).dataset.kind === this.placeKind));
    $('placeHint').textContent = m === 'place'
      ? 'Click the map to place. Press Esc or V when done.'
      : 'Pick a figure, then click the map to place it. Drag figures to move them.';
  }

  private rotateSelected(a: number) {
    const id = this.scene.selectedId;
    const t = this.scene.tokenList().find((x) => x.id === id);
    if (t) this.scene.updateToken(t.id, { rot: t.rot + a });
  }

  private duplicateSelected() {
    const id = this.scene.selectedId;
    const t = this.scene.tokenList().find((x) => x.id === id);
    if (!t) return;
    const off = this.scene.square * 1.1;
    this.scene.addToken({ ...t, id: uid(), name: this.nextName(t.kind), x: t.x + off, z: t.z });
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
    ($('labels') as HTMLInputElement).checked = v.labels;
    ($('hiq') as HTMLInputElement).checked = v.quality === 'high';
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
      this.toast('That file is not a DND3D scene');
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
