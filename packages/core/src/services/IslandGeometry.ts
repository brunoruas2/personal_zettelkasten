import type { AtlasIsland } from './AtlasModel';
import { cityRadius, seedOf, valueNoise, type City } from './IslandLayout';

/** Contornos de uma ilha, prontos para `Path2D` ou `<path d>`. Nunca gravados. */
export interface IslandGeometry {
  /** Costa. */
  land: string;
  /** Curvas de mar raso e fundo. */
  shallow: string;
  deep: string;
  /** Território de cada cidade, na ordem de `cities`. */
  cells: string[];
  /** Área de cada território e da ilha, em células da grade. */
  areas: number[];
  total: number;
  /** Caixa desenhada. */
  x: number;
  y: number;
  w: number;
  h: number;
}

const STEP = 5;

type Field = (i: number, j: number) => number;

/** *Marching squares*: contorno fechado de `f < 0` na grade. */
function contour(f: Field, x0: number, y0: number, w: number, h: number): string {
  // A borda conta como fora, para todo contorno fechar.
  const at: Field = (i, j) => (i <= 0 || j <= 0 || i >= w - 1 || j >= h - 1 ? Math.max(0.01, f(i, j)) : f(i, j));
  const mask = new Uint8Array(w * h);
  for (let j = 1; j < h - 1; j++) for (let i = 1; i < w - 1; i++) if (f(i, j) < 0) mask[j * w + i] = 1;
  const next = new Map<number, number>();
  const point = new Map<number, string>();
  const cut = (i: number, j: number, vertical: 0 | 1): number => {
    const key = (j * w + i) * 2 + vertical;
    if (!point.has(key)) {
      const a = at(i, j);
      const b = vertical ? at(i, j + 1) : at(i + 1, j);
      const t = a / (a - b);
      const x = x0 + (i + (vertical ? 0 : t)) * STEP;
      const y = y0 + (j + (vertical ? t : 0)) * STEP;
      point.set(key, `${x.toFixed(1)} ${y.toFixed(1)}`);
    }
    return key;
  };
  for (let j = 0; j < h - 1; j++) {
    for (let i = 0; i < w - 1; i++) {
      const m = mask[j * w + i] * 8 + mask[j * w + i + 1] * 4 + mask[(j + 1) * w + i + 1] * 2 + mask[(j + 1) * w + i];
      if (m === 0 || m === 15) continue;
      const T = () => cut(i, j, 0);
      const R = () => cut(i + 1, j, 1);
      const B = () => cut(i, j + 1, 0);
      const L = () => cut(i, j, 1);
      switch (m) {
        case 1: next.set(B(), L()); break;
        case 2: next.set(R(), B()); break;
        case 3: next.set(R(), L()); break;
        case 4: next.set(T(), R()); break;
        case 5: next.set(T(), L()); next.set(B(), R()); break;
        case 6: next.set(T(), B()); break;
        case 7: next.set(T(), L()); break;
        case 8: next.set(L(), T()); break;
        case 9: next.set(B(), T()); break;
        case 10: next.set(L(), B()); next.set(R(), T()); break;
        case 11: next.set(R(), T()); break;
        case 12: next.set(L(), R()); break;
        case 13: next.set(B(), R()); break;
        case 14: next.set(L(), B()); break;
      }
    }
  }
  let out = '';
  for (const start of [...next.keys()]) {
    const pts: string[] = [];
    for (let k = start; next.has(k); ) {
      pts.push(point.get(k)!);
      const n = next.get(k)!;
      next.delete(k);
      k = n;
    }
    if (pts.length > 3) out += `M${pts.join('L')}Z`;
  }
  return out;
}

/** Terra, mar e territórios a partir das posições: Voronoi com peso no raio. */
export function islandGeometry(key: string, cities: City[]): IslandGeometry {
  const seed = seedOf(key);
  const R = cities.map((c) => cityRadius(c.deg));
  const pad = 85;
  const snap = (v: number) => Math.floor(v / STEP) * STEP;
  const x0 = snap(Math.min(...cities.map((c, i) => c.x - R[i] - pad)));
  const y0 = snap(Math.min(...cities.map((c, i) => c.y - R[i] - pad)));
  const w = Math.ceil((Math.max(...cities.map((c, i) => c.x + R[i] + pad)) - x0) / STEP) + 1;
  const h = Math.ceil((Math.max(...cities.map((c, i) => c.y + R[i] + pad)) - y0) / STEP) + 1;
  const size = w * h;
  const X = new Float32Array(size);
  const Y = new Float32Array(size);
  // Distância (menos o raio) à cidade mais próxima e à segunda.
  const A = new Float32Array(size).fill(1e6);
  const B = new Float32Array(size).fill(1e6);
  const F = new Float32Array(size);
  const owner = new Int16Array(size).fill(-1);

  // Domínio torcido pelo ruído: as fronteiras saem irregulares.
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const q = j * w + i;
      const x = x0 + i * STEP;
      const y = y0 + j * STEP;
      X[q] = x + valueNoise(seed + 2, x / 26, y / 26) * 8;
      Y[q] = y + valueNoise(seed + 3, x / 26, y / 26) * 8;
    }
  }
  const box = (k: number, m: number) => {
    const r = R[k] + m;
    return {
      i0: Math.max(0, Math.floor((cities[k].x - r - x0) / STEP)),
      i1: Math.min(w - 1, Math.ceil((cities[k].x + r - x0) / STEP)),
      j0: Math.max(0, Math.floor((cities[k].y - r - y0) / STEP)),
      j1: Math.min(h - 1, Math.ceil((cities[k].y + r - y0) / STEP)),
    };
  };
  cities.forEach((c, k) => {
    const b = box(k, 80);
    for (let j = b.j0; j <= b.j1; j++) {
      for (let i = b.i0; i <= b.i1; i++) {
        const q = j * w + i;
        const v = Math.hypot(c.x - X[q], c.y - Y[q]) - R[k];
        if (v < A[q]) {
          B[q] = A[q];
          A[q] = v;
          owner[q] = k;
        } else if (v < B[q]) B[q] = v;
      }
    }
  });
  const areas = cities.map(() => 0);
  let total = 0;
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const q = j * w + i;
      // Mar alto: nenhuma curva passa por aqui.
      if (A[q] > 75) {
        F[q] = A[q];
        continue;
      }
      const x = x0 + i * STEP;
      const y = y0 + j * STEP;
      F[q] =
        A[q] -
        10 -
        Math.max(0, 18 - (B[q] - A[q])) * 0.6 -
        valueNoise(seed + 4, x / 44, y / 44) * 9 -
        valueNoise(seed + 5, x / 15, y / 15) * 4;
      if (F[q] < 0) total++;
      if (F[q] < -4 && B[q] - A[q] > 3.5) areas[owner[q]]++;
    }
  }
  const cells = cities.map((c, k) => {
    const b = box(k, 45);
    return contour(
      (i, j) => {
        const q = (b.j0 + j) * w + b.i0 + i;
        const other = owner[q] === k ? B[q] : A[q];
        return Math.max(F[q] + 4, Math.hypot(c.x - X[q], c.y - Y[q]) - R[k] - other + 3.5);
      },
      x0 + b.i0 * STEP,
      y0 + b.j0 * STEP,
      b.i1 - b.i0 + 1,
      b.j1 - b.j0 + 1,
    );
  });
  const level = (m: number) => contour((i, j) => F[j * w + i] - m, x0, y0, w, h);
  return {
    land: level(0),
    shallow: level(13),
    deep: level(27),
    cells,
    areas,
    total,
    x: x0,
    y: y0,
    w: (w - 1) * STEP,
    h: (h - 1) * STEP,
  };
}

/** Estrada (notas do hub em ordem) e ruas (pai → filho). */
export function islandRoads(island: Pick<AtlasIsland, 'kind' | 'trunk' | 'children'>, cities: City[]): string {
  const at = new Map(cities.map((c) => [c.id, `${c.x.toFixed(1)} ${c.y.toFixed(1)}`]));
  let d = '';
  if (island.kind === 'hub') {
    const pts = island.trunk.map((id) => at.get(id)).filter((p) => p !== undefined);
    if (pts.length > 1) d += `M${pts.join('L')}`;
  }
  for (const c of island.children) {
    const a = at.get(c.parent);
    const b = at.get(c.id);
    if (a && b) d += `M${a}L${b}`;
  }
  return d;
}
