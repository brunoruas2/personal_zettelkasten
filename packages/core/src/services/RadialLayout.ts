import type { Link } from '../models/Link';

/**
 * Layout do Mapa: uma árvore radial por cluster. Função pura e determinística —
 * os mesmos ids, links e raízes dão o mesmo desenho em qualquer aparelho, então
 * nada é gravado nem sincronizado.
 */

/** Distância mínima entre duas bolinhas (coordenadas de mundo). */
export const MIN_SEP = 120;
/** Distância mínima entre dois anéis. */
export const RING_GAP = 320;
/** Folga entre duas ilhas. */
export const ISLAND_GAP = 480;
/** Distância entre duas fileiras da mesma camada (faixa). */
export const ROW_GAP = MIN_SEP;
/** Teto de fileiras por fatia; acima disso `spread()` resolve o resto. */
const MAX_ROWS = 12;

export interface RadialInput {
  /** Zettels que aparecem no mapa. */
  ids: string[];
  links: Link[];
  /** Raízes de cluster, na ordem de prioridade (regras de cor). */
  roots: string[];
}

export interface RadialNode {
  x: number;
  y: number;
  /** Pai na árvore; `null` na raiz e nos avulsos. */
  parent: string | null;
  /** Raiz do cluster; `null` nos avulsos. */
  root: string | null;
}

interface Tree {
  root: string;
  /** Ordem de visita (pais antes dos filhos). */
  members: string[];
  nodes: Map<string, { x: number; y: number }>;
  radius: number;
}

const byId = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function radialLayout({ ids, links, roots }: RadialInput): Map<string, RadialNode> {
  const sorted = [...ids].sort(byId);
  const adj = new Map<string, Set<string>>(sorted.map((id) => [id, new Set<string>()]));
  /** `[[^pai]]`: de quem cita para o pai declarado. */
  const declared = new Map<string, Set<string>>();
  for (const l of links) {
    const a = adj.get(l.sourceId);
    const b = adj.get(l.targetId);
    if (!a || !b || l.sourceId === l.targetId) continue;
    a.add(l.targetId);
    b.add(l.sourceId);
    if (l.type === 'parent-ref') {
      const set = declared.get(l.sourceId) ?? new Set<string>();
      set.add(l.targetId);
      declared.set(l.sourceId, set);
    }
  }
  const degree = (id: string) => adj.get(id)!.size;
  const neighbors = new Map(sorted.map((id) => [id, [...adj.get(id)!].sort(byId)]));

  // Componentes conexos.
  const seen = new Set<string>();
  const components: string[][] = [];
  const isolated: string[] = [];
  for (const start of sorted) {
    if (seen.has(start)) continue;
    seen.add(start);
    const comp = [start];
    for (let q = 0; q < comp.length; q++) {
      for (const n of neighbors.get(comp[q])!) {
        if (seen.has(n)) continue;
        seen.add(n);
        comp.push(n);
      }
    }
    if (comp.length === 1 && !roots.includes(start)) isolated.push(start);
    else components.push(comp);
  }

  // Cluster de cada zettel: BFS simultânea de todas as raízes do componente.
  const rootOf = new Map<string, string>();
  const depth = new Map<string, number>();
  const trees: Tree[] = [];
  for (const comp of components) {
    const inComp = new Set(comp);
    let seeds = [...new Set(roots.filter((r) => inComp.has(r)))];
    if (seeds.length === 0) {
      seeds = [comp.reduce((best, id) => (degree(id) > degree(best) || (degree(id) === degree(best) && id < best) ? id : best))];
    }
    const queue = [...seeds];
    for (const s of seeds) {
      rootOf.set(s, s);
      depth.set(s, 0);
    }
    for (let q = 0; q < queue.length; q++) {
      const id = queue[q];
      for (const n of neighbors.get(id)!) {
        if (depth.has(n)) continue;
        depth.set(n, depth.get(id)! + 1);
        rootOf.set(n, rootOf.get(id)!);
        queue.push(n);
      }
    }
    for (const s of seeds) {
      trees.push({ root: s, members: queue.filter((id) => rootOf.get(id) === s), nodes: new Map(), radius: 0 });
    }
  }

  // Pai na árvore: um anel acima, mesmo cluster.
  const parent = new Map<string, string>();
  for (const [id, d] of depth) {
    if (d === 0) continue;
    const up = neighbors.get(id)!.filter((n) => depth.get(n) === d - 1 && rootOf.get(n) === rootOf.get(id));
    const marked = up.filter((n) => declared.get(id)?.has(n));
    const pool = marked.length ? marked : up;
    parent.set(id, pool.reduce((best, n) => (degree(n) > degree(best) ? n : best)));
  }

  for (const tree of trees) placeTree(tree, neighbors, parent, depth);

  const out = new Map<string, RadialNode>();
  const centers = packIslands(trees);
  let right = 0;
  let bottom = 0;
  let left = 0;
  trees.forEach((tree, i) => {
    const c = centers[i];
    right = Math.max(right, c.x + tree.radius);
    left = Math.min(left, c.x - tree.radius);
    bottom = Math.max(bottom, c.y + tree.radius);
    for (const id of tree.members) {
      const p = tree.nodes.get(id)!;
      out.set(id, {
        x: Math.round(c.x + p.x),
        y: Math.round(c.y + p.y),
        parent: parent.get(id) ?? null,
        root: tree.root,
      });
    }
  });

  // Avulsos: grade abaixo das ilhas (ou na origem, se não há ilhas).
  if (isolated.length) {
    const width = Math.max(right - left, Math.ceil(Math.sqrt(isolated.length)) * MIN_SEP);
    const columns = Math.max(1, Math.floor(width / MIN_SEP));
    const top = trees.length ? bottom + ISLAND_GAP : 0;
    const startX = trees.length ? left : -((columns - 1) * MIN_SEP) / 2;
    isolated.forEach((id, i) => {
      out.set(id, {
        x: Math.round(startX + (i % columns) * MIN_SEP),
        y: Math.round(top + Math.floor(i / columns) * MIN_SEP),
        parent: null,
        root: null,
      });
    });
  }
  return out;
}

/** Posiciona um cluster em torno da origem. */
function placeTree(
  tree: Tree,
  neighbors: Map<string, string[]>,
  parent: Map<string, string>,
  depth: Map<string, number>,
): void {
  const children = new Map<string, string[]>();
  for (const id of tree.members) {
    const p = parent.get(id);
    if (p === undefined) continue;
    const list = children.get(p);
    if (list) list.push(id);
    else children.set(p, [id]);
  }

  // Peso do ramo = ele mesmo + descendentes (filhos vêm depois dos pais em `members`).
  const weight = new Map<string, number>(tree.members.map((id) => [id, 1]));
  for (let i = tree.members.length - 1; i > 0; i--) {
    const id = tree.members[i];
    const p = parent.get(id);
    if (p !== undefined) weight.set(p, weight.get(p)! + weight.get(id)!);
  }

  // Fatia angular: cada filho herda uma parte da fatia do pai, por descendentes.
  const angle = new Map<string, number>();
  const span = new Map<string, [number, number]>([[tree.root, [0, Math.PI * 2]]]);
  for (const id of tree.members) {
    const kids = children.get(id);
    if (!kids) continue;
    const [from, to] = span.get(id)!;
    const total = weight.get(id)! - 1; // soma dos pesos dos filhos
    let cursor = from;
    for (const kid of orderSiblings(kids, children, neighbors, weight)) {
      const size = ((to - from) * weight.get(kid)!) / total;
      span.set(kid, [cursor, cursor + size]);
      angle.set(kid, cursor + size / 2);
      cursor += size;
    }
  }

  const layers: string[][] = [];
  for (const id of tree.members) {
    const d = depth.get(id)!;
    (layers[d] ??= []).push(id);
  }

  // Cada camada é uma faixa de 1..N fileiras; a seguinte começa depois da mais externa.
  tree.nodes.set(tree.root, { x: 0, y: 0 });
  let outer = 0;
  for (let d = 1; d < layers.length; d++) {
    const byParent = new Map<string, string[]>();
    for (const id of layers[d]) {
      const p = parent.get(id)!;
      const list = byParent.get(p);
      if (list) list.push(id);
      else byParent.set(p, [id]);
    }
    const groups = [...byParent].map(([p, kids]) => {
      const [from, to] = span.get(p)!;
      kids.sort((a, b) => angle.get(a)! - angle.get(b)! || byId(a, b));
      return { kids, theta: to - from };
    });

    let r0 = outer + RING_GAP;
    let plan = planRows(groups, r0);
    for (let it = 0; it < 8; it++) {
      // Cada fileira precisa caber na volta toda.
      const need = Math.max(...plan.pop.map((n, j) => (n * MIN_SEP * 1.05) / (Math.PI * 2) - j * ROW_GAP));
      if (need <= r0 + 0.5) break;
      r0 = need;
      plan = planRows(groups, r0);
    }

    for (let j = 0; j < plan.rows; j++) {
      const r = r0 + j * ROW_GAP;
      const row = layers[d]
        .filter((id) => plan.rowOf.get(id) === j)
        .sort((a, b) => angle.get(a)! - angle.get(b)! || byId(a, b));
      const angles = spread(row.map((id) => angle.get(id)!), (MIN_SEP * 1.02) / r);
      row.forEach((id, i) => {
        tree.nodes.set(id, { x: Math.cos(angles[i]) * r, y: Math.sin(angles[i]) * r });
      });
    }
    outer = r0 + (plan.rows - 1) * ROW_GAP;
  }
  tree.radius = outer + MIN_SEP / 2;
}

/**
 * Escolhe a fileira de cada zettel de uma camada. Por pai: o menor número de
 * fileiras cuja capacidade (bolinhas que cabem na fatia do pai) chega ao
 * número de filhos; os filhos se alternam entre elas, em cotas proporcionais
 * à capacidade de cada fileira.
 */
function planRows(
  groups: { kids: string[]; theta: number }[],
  r0: number,
): { rowOf: Map<string, number>; pop: number[]; rows: number } {
  const rowOf = new Map<string, number>();
  const pop: number[] = [];
  let rows = 1;
  for (const { kids, theta } of groups) {
    const caps: number[] = [];
    let total = 0;
    while (caps.length < MAX_ROWS && total < kids.length) {
      const cap = Math.max(1, Math.floor(((r0 + caps.length * ROW_GAP) * theta) / (MIN_SEP * 1.02)));
      caps.push(cap);
      total += cap;
    }
    const m = caps.length;
    rows = Math.max(rows, m);
    const quota = caps.map((c) => Math.min(c, Math.floor((kids.length * c) / total)));
    let left = kids.length - quota.reduce((a, b) => a + b, 0);
    for (let j = m - 1; left > 0; j = j === 0 ? m - 1 : j - 1) {
      if (quota[j] < caps[j] || total < kids.length) {
        quota[j]++;
        left--;
      }
    }
    let j = 0;
    for (const id of kids) {
      while (quota[j % m] === 0) j++;
      const row = j % m;
      quota[row]--;
      j++;
      rowOf.set(id, row);
      pop[row] = (pop[row] ?? 0) + 1;
    }
  }
  return { rowOf, pop, rows };
}

/**
 * Ordem dos irmãos: começa pelo maior ramo e segue sempre pelo que mais
 * compartilha links com o anterior (empate: maior, depois id).
 */
function orderSiblings(
  kids: string[],
  children: Map<string, string[]>,
  neighbors: Map<string, string[]>,
  weight: Map<string, number>,
): string[] {
  const bySize = [...kids].sort((a, b) => weight.get(b)! - weight.get(a)! || byId(a, b));
  if (kids.length < 3) return bySize;

  const branchOf = new Map<string, string>();
  for (const kid of kids) {
    const queue = [kid];
    for (let q = 0; q < queue.length; q++) {
      branchOf.set(queue[q], kid);
      queue.push(...(children.get(queue[q]) ?? []));
    }
  }
  const shared = new Map<string, Map<string, number>>(kids.map((k) => [k, new Map()]));
  for (const [node, branch] of branchOf) {
    for (const n of neighbors.get(node)!) {
      const other = branchOf.get(n);
      if (other === undefined || other === branch) continue;
      const m = shared.get(branch)!;
      m.set(other, (m.get(other) ?? 0) + 1);
    }
  }

  const done = new Set<string>();
  const order: string[] = [];
  let next = 0; // próximo maior ainda livre
  let current: string | undefined = bySize[0];
  while (current !== undefined) {
    order.push(current);
    done.add(current);
    let best: string | undefined;
    let bestScore = 0;
    for (const [other, score] of shared.get(current)!) {
      if (done.has(other)) continue;
      if (
        score > bestScore ||
        (score === bestScore && best !== undefined && (weight.get(other)! - weight.get(best)! || byId(best, other)) > 0)
      ) {
        best = other;
        bestScore = score;
      }
    }
    while (next < bySize.length && done.has(bySize[next])) next++;
    current = best ?? bySize[next];
  }
  return order;
}

/**
 * Afasta ângulos (já ordenados) até a separação mínima `min`, mexendo o menos
 * possível. O raio do anel garante que todos cabem na volta.
 */
function spread(desired: number[], min: number): number[] {
  const n = desired.length;
  const out = [...desired];
  for (let i = 1; i < n; i++) out[i] = Math.max(out[i], out[i - 1] + min);
  // Fechamento do círculo: o último não pode encostar no primeiro.
  const limit = out[0] + Math.PI * 2 - min;
  if (n > 1 && out[n - 1] > limit) {
    out[n - 1] = limit;
    for (let i = n - 2; i > 0; i--) out[i] = Math.min(out[i], out[i + 1] - min);
  }
  return out;
}

/** Ilhas da maior para a menor, cada uma na primeira vaga livre de uma espiral. */
function packIslands(trees: Tree[]): { x: number; y: number }[] {
  const order = trees.map((_, i) => i).sort((a, b) => trees[b].radius - trees[a].radius || byId(trees[a].root, trees[b].root));
  const centers: { x: number; y: number }[] = new Array(trees.length);
  const placed: number[] = [];
  const free = (x: number, y: number, r: number) =>
    placed.every((j) => Math.hypot(centers[j].x - x, centers[j].y - y) >= r + trees[j].radius + ISLAND_GAP);
  // A espiral não volta atrás: ilhas seguintes são menores ou iguais, então o
  // custo não cresce com (ilhas × pontos já percorridos).
  let t = 0;
  let lastRadius = Infinity;
  for (const i of order) {
    const r = trees[i].radius;
    if (r < lastRadius * 0.8) t = 0;
    lastRadius = r;
    const step = r + ISLAND_GAP / 2;
    for (;;) {
      const rho = (step * t) / (Math.PI * 2);
      const x = rho * Math.cos(t);
      const y = rho * Math.sin(t);
      if (free(x, y, r)) {
        centers[i] = { x, y };
        placed.push(i);
        break;
      }
      t += Math.min(0.5, step / Math.max(step, rho) / 2);
    }
  }
  return centers;
}
