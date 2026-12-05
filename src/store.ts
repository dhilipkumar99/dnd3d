// Per-map persistence in localStorage, plus a portable scene file for sharing.

import type { AnalyzeOptions } from './map/analyze';
import type { TokenData } from './scene/tokens';
import type { ViewSettings } from './scene/MapScene';

const NS = 'dnd3d:v1';

export interface WallState {
  edits: number[];
  /** upper-floor edits (1 add, 2 remove) */
  slab?: number[];
  /** storey count chosen by the user */
  stories?: number;
  opts: AnalyzeOptions;
  w: number;
  h: number;
}

export interface SceneFile {
  app: 'dnd3d';
  version: 1;
  map: string;
  tokens: TokenData[];
  walls: WallState | null;
}

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(`${NS}:${key}`);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch { return fallback; }
}
function write(key: string, v: unknown) {
  try { localStorage.setItem(`${NS}:${key}`, JSON.stringify(v)); } catch { /* quota or private mode */ }
}

export const store = {
  tokens: (map: string) => read<TokenData[]>(`tokens:${map}`, []),
  saveTokens: (map: string, t: TokenData[]) => write(`tokens:${map}`, t),
  walls: (map: string) => read<WallState | null>(`walls2:${map}`, null),
  saveWalls: (map: string, s: WallState) => write(`walls2:${map}`, s),
  view: () => read<Partial<ViewSettings>>('view2', {}),
  saveView: (v: ViewSettings) => write('view2', v),
  lastMap: () => read<string | null>('last', null),
  saveLastMap: (m: string) => write('last', m),
};

/** run-length encode a sparse edit mask as [value, length, value, length, ...] */
export function rle(a: Uint8Array): number[] {
  const out: number[] = [];
  let i = 0;
  while (i < a.length) {
    const v = a[i]; let j = i + 1;
    while (j < a.length && a[j] === v) j++;
    out.push(v, j - i);
    i = j;
  }
  return out;
}

export function unrle(r: number[], n: number): Uint8Array {
  const a = new Uint8Array(n);
  let k = 0;
  for (let i = 0; i + 1 < r.length && k < n; i += 2) { a.fill(r[i], k, Math.min(n, k + r[i + 1])); k += r[i + 1]; }
  return a;
}
