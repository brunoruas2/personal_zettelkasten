import type { MapIslandData } from '../models/MapIsland';
import type { AtlasIsland } from './AtlasModel';

/**
 * Posição das cidades de uma ilha, por crescimento celular: cada cidade nova
 * nasce encostada no pai, virada para o mar, e empurra quem estiver no caminho.
 * Puro e determinístico: a mesma entrada dá o mesmo desenho em todo aparelho.
 */

export interface City {
  id: string;
  x: number;
  y: number;
  /** Conexões: dão o raio. */
  deg: number;
}

/** Distância mínima entre troncos vizinhos na geração. */
const TRUNK_GAP = 56;
/** Folga entre os raios de duas cidades. */
export const CITY_GAP = 9;
/** Vão entre cidades a partir do qual a terra se parte. Numa ilha saudável ele fica abaixo de 23. */
export const JOIN_GAP = 30;
/** Folga entre ilhas. */
export const ISLAND_GAP = 42;

export function cityRadius(deg: number): number {
  return Math.min(74, 15 + 11 * Math.sqrt(Math.max(1, deg)));
}

const hyp = Math.hypot;
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/** FNV-1a: a identidade da ilha decide a forma dela, sempre a mesma. */
export function seedOf(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Pseudoaleatório em [0, 1) para um par de inteiros. */
export function hash2(s: number, a: number, b: number): number {
  let h = Math.imul(s ^ Math.imul(a, 374761393) ^ Math.imul(b, 668265263), 1274126177);
  h ^= h >>> 15;
  h = Math.imul(h, 2246822519);
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

/** Ruído de valor suave em [-1, 1]. */
export function valueNoise(s: number, x: number, y: number): number {
  const i = Math.floor(x);
  const j = Math.floor(y);
  let u = x - i;
  let v = y - j;
  u = u * u * (3 - 2 * u);
  v = v * v * (3 - 2 * v);
  const a = hash2(s, i, j);
  const b = hash2(s, i + 1, j);
  const c = hash2(s, i, j + 1);
  const d = hash2(s, i + 1, j + 1);
  return (a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v) * 2 - 1;
}

/** Feitios: para onde a ilha prefere crescer (menor = melhor). */
const SHAPES: ((x: number, y: number) => number)[] = [
  // serpente
  (x, y) => Math.abs(y - 85 * Math.sin(x / 80)) * 1.7 + Math.abs(x) * 0.55,
  // crescente
  (x, y) => {
    const r = 125;
    const a = Math.atan2(y, x + r);
    return Math.abs(hyp(x + r, y) - r) * 1.8 + Math.abs(a) * r * 0.5 + (Math.abs(a) > 2.5 ? 400 : 0);
  },
  // três braços
  (x, y) => {
    let m = Infinity;
    for (let k = 0; k < 3; k++) {
      const a = k * 2.094;
      const p = x * Math.cos(a) + y * Math.sin(a);
      m = Math.min(m, p > 0 ? Math.abs(-x * Math.sin(a) + y * Math.cos(a)) : hyp(x, y));
    }
    return m * 1.8 + hyp(x, y) * 0.5;
  },
  // oval
  (x, y) => hyp(x, y * 2.1),
  // maciço
  (x, y) => hyp(x, y),
];

/** Tronco: cada cidade encosta em alguma anterior, no ponto que o feitio preferir. */
function growTrunk(count: number, seed: number, shape: number, road: boolean): { x: number; y: number }[] {
  const rot = hash2(seed, 1, 1) * Math.PI * 2;
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  const relief = (x: number, y: number) =>
    SHAPES[shape](x * cos + y * sin, -x * sin + y * cos) + valueNoise(seed + 7, x / 70, y / 70) * 38;
  const pts = [{ x: 0, y: 0 }];
  for (let i = 1; i < count; i++) {
    const prev = pts[i - 1];
    let best = { x: prev.x + TRUNK_GAP, y: prev.y };
    let score = Infinity;
    pts.forEach((q, j) => {
      for (let k = 0; k < 16; k++) {
        const a = (k + hash2(seed, i * 31 + j, k)) * (Math.PI / 8);
        const r = TRUNK_GAP * (1 + hash2(seed, j, i * 17 + k) * 0.28);
        const x = q.x + Math.cos(a) * r;
        const y = q.y + Math.sin(a) * r;
        // No hub, a nota seguinte fica perto da anterior.
        const v = relief(x, y) + (road ? hyp(x - prev.x, y - prev.y) * 0.9 : 0);
        if (v >= score || pts.some((p) => hyp(p.x - x, p.y - y) < TRUNK_GAP)) continue;
        score = v;
        best = { x, y };
      }
    });
    pts.push(best);
  }
  return pts.slice(0, count).map((p) => ({ x: p.x * 1.09, y: p.y * 1.09 }));
}

/** Terra atravessada por um raio que sai de (x, y) no ângulo `a`. */
function cover(cities: City[], R: number[], x: number, y: number, a: number, skip: number): number {
  const c = Math.cos(a);
  const s = Math.sin(a);
  let sum = 0;
  for (let j = 0; j < cities.length; j++) {
    if (j === skip) continue;
    const dx = cities[j].x - x;
    const dy = cities[j].y - y;
    if (dx * c + dy * s <= 0) continue;
    const h2 = (R[j] + 5) ** 2 - (dx * s - dy * c) ** 2;
    if (h2 > 0) sum += 2 * Math.sqrt(h2);
  }
  return sum;
}

/** Desfaz sobreposições; quem está mais perto da costa se move mais. */
function relax(cities: City[]): void {
  const n = cities.length;
  const R = cities.map((c) => cityRadius(c.deg));
  const depth = cities.map((c, i) => {
    let m = Infinity;
    for (let k = 0; k < 16; k++) m = Math.min(m, cover(cities, R, c.x, c.y, (k * Math.PI) / 8, i));
    return m;
  });
  for (let it = 0; it < 900; it++) {
    let worst = 0;
    // O viés da costa decai para a conta convergir.
    const bias = Math.max(0, 1 - it / 250);
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const need = R[i] + R[j] + CITY_GAP;
        let dx = cities[j].x - cities[i].x;
        let dy = cities[j].y - cities[i].y;
        if (Math.abs(dx) > need || Math.abs(dy) > need) continue;
        const d = hyp(dx, dy);
        const over = need - d;
        if (over <= 0) continue;
        worst = Math.max(worst, over);
        const wj = 0.5 + clamp((depth[i] - depth[j]) / 90, -0.42, 0.42) * bias;
        if (d < 4) {
          dx = Math.cos(i * 2.4 + j);
          dy = Math.sin(i * 2.4 + j);
        } else {
          dx /= d;
          dy /= d;
        }
        cities[i].x -= dx * over * (1 - wj);
        cities[i].y -= dy * over * (1 - wj);
        cities[j].x += dx * over * wj;
        cities[j].y += dy * over * wj;
      }
    }
    if (worst < 0.4) break;
  }
}

/** Divisão celular: a cidade nova encosta em `parent`, na direção com menos terra. */
function birth(cities: City[], id: string, deg: number, parent: number, seed: number): void {
  const R = cities.map((c) => cityRadius(c.deg));
  const p = cities[parent];
  const n = cities.length;
  let best = 0;
  let score = Infinity;
  for (let k = 0; k < 48; k++) {
    const a = (k * Math.PI) / 24;
    let v = valueNoise(seed + 9, n * 1.7, k / 5) * 14;
    for (const w of [-0.6, -0.3, 0, 0.3, 0.6]) v += cover(cities, R, p.x, p.y, a + w, parent) * (w ? 0.5 : 1);
    if (v < score) {
      score = v;
      best = a;
    }
  }
  const d = R[parent] + cityRadius(deg) + CITY_GAP;
  cities.push({ id, deg, x: p.x + Math.cos(best) * d, y: p.y + Math.sin(best) * d });
  relax(cities);
}

/**
 * Ilha que se partiu quando as notas do meio saíram: o maior pedaço fica parado
 * e os outros encostam nele inteiros. Devolve se algo andou.
 */
function joinPieces(cities: City[]): boolean {
  const n = cities.length;
  const R = cities.map((c) => cityRadius(c.deg));
  const gap = (i: number, j: number) => hyp(cities[i].x - cities[j].x, cities[i].y - cities[j].y) - R[i] - R[j];
  const piece = new Array<number>(n).fill(-1);
  const pieces: number[][] = [];
  for (let s = 0; s < n; s++) {
    if (piece[s] >= 0) continue;
    const group = [s];
    piece[s] = pieces.length;
    for (let q = 0; q < group.length; q++) {
      for (let j = 0; j < n; j++) {
        if (piece[j] >= 0 || gap(group[q], j) >= JOIN_GAP) continue;
        piece[j] = pieces.length;
        group.push(j);
      }
    }
    pieces.push(group);
  }
  if (pieces.length < 2) return false;

  const main = pieces.reduce((a, b) => (b.length > a.length ? b : a)).slice();
  const rest = new Set(pieces.filter((p) => piece[p[0]] !== piece[main[0]]));
  while (rest.size > 0) {
    let best: { p: number[]; i: number; j: number; g: number } | null = null;
    for (const p of rest) {
      for (const j of p) {
        for (const i of main) {
          const g = gap(i, j);
          if (!best || g < best.g) best = { p, i, j, g };
        }
      }
    }
    const { p, i, j, g } = best!;
    const d = hyp(cities[i].x - cities[j].x, cities[i].y - cities[j].y);
    const step = Math.max(0, g - CITY_GAP) / d;
    const dx = (cities[i].x - cities[j].x) * step;
    const dy = (cities[i].y - cities[j].y) * step;
    for (const k of p) {
      cities[k].x += dx;
      cities[k].y += dy;
    }
    main.push(...p);
    rest.delete(p);
  }
  relax(cities);
  return true;
}

export interface Reconciled {
  cities: City[];
  /** Precisa gravar (nasceu, sumiu, mudou de tamanho ou a ilha partida se juntou). */
  changed: boolean;
  /** Ids que nasceram agora. */
  born: string[];
  /** Ids que já existiam e ganharam conexão. */
  grew: string[];
}

/**
 * Leva a ilha gravada ao estado atual dos links. Sem `stored`, gera do zero.
 * Só relaxa quando nasce cidade ou alguma ganha conexão: uma sobreposição
 * residual não pode disparar gravação nova a cada abertura. `known` = o zettel
 * existe neste aparelho: cidade de zettel desconhecido pode só não ter chegado
 * ainda, e não conta como apagada. `settled` = as notas já estão em dia com as
 * ilhas: a cidade desconhecida foi mesmo apagada, e o buraco dela pode fechar.
 */
export function reconcileIsland(
  island: Pick<AtlasIsland, 'key' | 'kind' | 'trunk' | 'children'>,
  degree: (id: string) => number,
  stored: MapIslandData | null,
  known: (id: string) => boolean = () => true,
  settled = false,
): Reconciled {
  const seed = seedOf(island.key);
  const all = island.trunk.concat(island.children.map((c) => c.id));
  const old = stored ? all.filter((id) => stored.c[id]) : [];

  if (!stored || old.length === 0) {
    // Notas soltas formam um maciço; as demais têm feitio próprio.
    const shape = island.kind === 'loose' ? SHAPES.length - 1 : Math.floor(hash2(seed, 5, 3) * SHAPES.length);
    const pts = growTrunk(island.trunk.length, seed, shape, island.kind === 'hub');
    const cities: City[] = island.trunk.map((id, i) => ({ id, ...pts[i], deg: degree(id) }));
    relax(cities);
    const at = new Map(cities.map((c, i) => [c.id, i]));
    for (const c of island.children) {
      at.set(c.id, cities.length);
      birth(cities, c.id, degree(c.id), at.get(c.parent)!, seed);
    }
    return { cities, changed: true, born: all, grew: [] };
  }

  const cities: City[] = old.map((id) => ({ id, x: stored.c[id][0], y: stored.c[id][1], deg: degree(id) }));
  const at = new Map(cities.map((c, i) => [c.id, i]));
  const born = all.filter((id) => !at.has(id));
  const grew = old.filter((id) => degree(id) > stored.c[id][2]);
  const resized = old.some((id) => degree(id) !== stored.c[id][2]);
  const mine = new Set(old);
  const gone = Object.keys(stored.c).filter((id) => !mine.has(id));
  const removed = gone.some(known);
  const joined = (settled || gone.every(known)) && joinPieces(cities);
  if (grew.length > 0 && born.length === 0) relax(cities);
  const parentOf = new Map(island.children.map((c) => [c.id, c.parent]));
  for (const id of born) {
    let anchor = at.get(parentOf.get(id) ?? '');
    // Sem pai na ilha: nota nova nasce ao lado da anterior já posicionada.
    for (let i = island.trunk.indexOf(id) - 1; i >= 0 && anchor === undefined; i--) anchor = at.get(island.trunk[i]);
    at.set(id, cities.length);
    birth(cities, id, degree(id), anchor ?? 0, seed);
  }
  return { cities, changed: born.length > 0 || removed || resized || joined, born, grew };
}

const round = (v: number) => Math.round(v * 10) / 10;

export function toIslandData(cities: City[], x: number, y: number): MapIslandData {
  const c: MapIslandData['c'] = {};
  for (const k of cities) c[k.id] = [round(k.x), round(k.y), k.deg];
  return { v: 1, x: round(x), y: round(y), c };
}

export function citiesOf(data: MapIslandData): City[] {
  return Object.entries(data.c).map(([id, [x, y, deg]]) => ({ id, x, y, deg }));
}

/** Diferença entre dois estados da mesma ilha, em ids. */
export interface IslandDiff {
  /** Só no depois. */
  born: string[];
  /** Só no antes. */
  left: string[];
  /** Nos dois, com mais conexões no depois. */
  grew: string[];
  /** Nos dois, com menos conexões no depois. */
  lost: string[];
}

/** O que mudou entre `before` e `after`; `null` se nada mudou. Posição não conta. */
export function islandDiff(before: City[], after: City[]): IslandDiff | null {
  const old = new Map(before.map((c) => [c.id, c.deg]));
  const now = new Set(after.map((c) => c.id));
  const ids = (list: City[]) => list.map((c) => c.id);
  const d: IslandDiff = {
    born: ids(after.filter((c) => !old.has(c.id))),
    left: ids(before.filter((c) => !now.has(c.id))),
    grew: ids(after.filter((c) => c.deg > (old.get(c.id) ?? Infinity))),
    lost: ids(after.filter((c) => c.deg < (old.get(c.id) ?? -Infinity))),
  };
  return d.born.length + d.left.length + d.grew.length + d.lost.length > 0 ? d : null;
}

/**
 * `before` como se as notas apagadas nunca tivessem existido: sem elas e sem as
 * conexões que elas levaram. Apagar nota não é notícia no aviso do mapa.
 */
export function withoutDeleted(before: City[], after: City[], known: (id: string) => boolean): City[] {
  const now = new Map(after.map((c) => [c.id, c.deg]));
  return before.filter((c) => known(c.id)).map((c) => ({ ...c, deg: Math.min(c.deg, now.get(c.id) ?? c.deg) }));
}

// --- arquipélago: onde cada ilha fica ---

export interface IslandBody {
  /** Círculos ocupados, relativos à ilha: [x, y, raio]. */
  circles: [number, number, number][];
  x: number;
  y: number;
  size: number;
}

/** Centro e base do nome da ilha, acima da costa. */
export function labelAnchor(cities: City[]): { x: number; y: number } {
  const topOf = (c: City) => c.y - cityRadius(c.deg);
  const top = Math.min(...cities.map(topOf));
  const near = cities.filter((c) => topOf(c) < top + 62);
  return { x: near.reduce((a, c) => a + c.x / near.length, 0), y: top - 30 };
}

/** Cidades mais o espaço do nome (`half` = meia largura dele no mundo). */
export function islandBody(cities: City[], x: number, y: number, half = 150): IslandBody {
  const l = labelAnchor(cities);
  const circles: IslandBody['circles'] = cities.map((c) => [c.x, c.y, cityRadius(c.deg)]);
  for (const f of [-1, -0.66, -0.33, 0, 0.33, 0.66, 1]) circles.push([l.x + f * half, l.y - 14, 18]);
  return { circles, x, y, size: cities.length };
}

/** Quanto falta de distância entre duas ilhas, com `a` em (ax, ay); 0 = livres. */
function overlap(a: IslandBody, b: IslandBody, ax: number, ay: number): number {
  let o = 0;
  for (const p of a.circles) {
    for (const q of b.circles) {
      const need = p[2] + q[2] + ISLAND_GAP;
      const dx = p[0] + ax - q[0] - b.x;
      const dy = p[1] + ay - q[1] - b.y;
      if (Math.abs(dx) > need || Math.abs(dy) > need) continue;
      o = Math.max(o, need - hyp(dx, dy));
    }
  }
  return o;
}

/** Caixa dos círculos: [minX, minY, maxX, maxY], relativa à ilha. */
function extent(b: IslandBody): [number, number, number, number] {
  return [
    Math.min(...b.circles.map((c) => c[0] - c[2])),
    Math.min(...b.circles.map((c) => c[1] - c[2])),
    Math.max(...b.circles.map((c) => c[0] + c[2])),
    Math.max(...b.circles.map((c) => c[1] + c[2])),
  ];
}

function middle(b: IslandBody): [number, number] {
  const xs = b.circles.map((c) => c[0]);
  const ys = b.circles.map((c) => c[1]);
  return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
}

/** Vaga livre mais perto do centro para uma ilha nova. */
export function findHome(body: IslandBody, others: IslandBody[]): { x: number; y: number } {
  const [mx, my] = middle(body);
  const mine = extent(body);
  const boxes = others.map(extent);
  // Círculos grandes primeiro: a vaga ruim é recusada cedo.
  const big = [...body.circles].sort((a, b) => b[2] - a[2]);
  const free = (o: IslandBody, k: number, x: number, y: number) => {
    const e = boxes[k];
    if (
      mine[0] + x >= e[2] + o.x + ISLAND_GAP ||
      mine[2] + x <= e[0] + o.x - ISLAND_GAP ||
      mine[1] + y >= e[3] + o.y + ISLAND_GAP ||
      mine[3] + y <= e[1] + o.y - ISLAND_GAP
    ) {
      return true;
    }
    const dx = x - o.x;
    const dy = y - o.y;
    return big.every((p) =>
      o.circles.every((q) => (p[0] + dx - q[0]) ** 2 + (p[1] + dy - q[1]) ** 2 >= (p[2] + q[2] + ISLAND_GAP) ** 2),
    );
  };
  for (let r = 0; others.length > 0 && r < 60_000; r += 40) {
    const n = Math.max(1, Math.ceil((Math.PI * 2 * r) / 80));
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2;
      // Arquipélago mais largo que alto, como a tela.
      const x = Math.cos(a) * r - mx;
      const y = Math.sin(a) * r * 0.85 - my;
      if (others.every((o, i) => free(o, i, x, y))) return { x, y };
    }
  }
  return { x: -mx, y: -my };
}

/** Ilhas que se encostaram ao crescer: a menor desliza inteira, sem se deformar. */
export function driftIslands(bodies: IslandBody[]): void {
  const mids = bodies.map(middle);
  for (let it = 0; it < 80; it++) {
    let hit = false;
    for (let i = 0; i < bodies.length; i++) {
      for (let j = i + 1; j < bodies.length; j++) {
        const o = overlap(bodies[i], bodies[j], bodies[i].x, bodies[i].y);
        if (o < 1) continue;
        hit = true;
        const [big, small] = bodies[i].size >= bodies[j].size ? [i, j] : [j, i];
        let dx = mids[small][0] + bodies[small].x - mids[big][0] - bodies[big].x;
        let dy = mids[small][1] + bodies[small].y - mids[big][1] - bodies[big].y;
        const d = hyp(dx, dy);
        dx = d < 1 ? 1 : dx / d;
        dy = d < 1 ? 0 : dy / d;
        bodies[small].x += dx * o;
        bodies[small].y += dy * o;
      }
    }
    if (!hit) return;
  }
}

/**
 * Fecha o espaço que ilhas sumidas ou encolhidas deixaram: a maior fica parada e
 * as outras, da mais próxima à mais distante, vão em linha reta até ela e param
 * na folga da primeira que encontrarem. Chamar depois de `driftIslands`.
 */
export function gatherIslands(bodies: IslandBody[]): void {
  if (bodies.length < 2) return;
  const mids = bodies.map((b) => {
    const [x, y] = middle(b);
    return { b, x: x + b.x, y: y + b.y };
  });
  const big = mids.reduce((a, m) => (m.b.size > a.b.size ? m : a));
  const far = (m: { x: number; y: number }) => hyp(m.x - big.x, m.y - big.y);
  const placed = [big.b];
  for (const m of mids.filter((k) => k !== big).sort((a, b) => far(a) - far(b))) {
    const d = far(m);
    if (d >= 1) {
      const ux = (big.x - m.x) / d;
      const uy = (big.y - m.y) / d;
      // Quanto dá para andar até o primeiro círculo encostar na folga.
      let walk = d;
      for (const o of placed) {
        for (const p of m.b.circles) {
          for (const q of o.circles) {
            const rx = p[0] + m.b.x - q[0] - o.x;
            const ry = p[1] + m.b.y - q[1] - o.y;
            const along = rx * ux + ry * uy;
            if (along >= 0) continue;
            const disc = along * along - (rx * rx + ry * ry - (p[2] + q[2] + ISLAND_GAP) ** 2);
            if (disc > 0) walk = Math.min(walk, Math.max(0, -along - Math.sqrt(disc)));
          }
        }
      }
      m.b.x += ux * walk;
      m.b.y += uy * walk;
    }
    placed.push(m.b);
  }
}
