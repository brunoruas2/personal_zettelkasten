import { describe, expect, it } from 'vitest';
import type { Link } from '../models/Link';
import { ISLAND_GAP, MIN_SEP, radialLayout, type RadialNode } from './RadialLayout';

const link = (sourceId: string, targetId: string, type?: 'parent-ref'): Link =>
  type ? { sourceId, targetId, type } : { sourceId, targetId };

const dist = (a: RadialNode, b: RadialNode) => Math.hypot(a.x - b.x, a.y - b.y);

/** Árvore de `n` nós com alguns links cruzados, determinística. */
function synthetic(n: number, clusters: number) {
  const ids = Array.from({ length: n }, (_, i) => `z${String(i).padStart(6, '0')}`);
  const links: Link[] = [];
  let seed = 7;
  const rnd = (m: number) => (seed = (seed * 48271) % 2147483647) % m;
  const size = Math.ceil(n / clusters);
  for (let i = 0; i < n; i++) {
    const start = Math.floor(i / size) * size;
    if (i === start) continue;
    links.push(link(ids[start + rnd(i - start)], ids[i]));
    if (rnd(10) === 0) links.push(link(ids[i], ids[start + rnd(i - start)]));
  }
  return { ids, links, roots: Array.from({ length: clusters }, (_, c) => ids[c * size]) };
}

function closestPair(nodes: RadialNode[]): number {
  const sorted = [...nodes].sort((a, b) => a.x - b.x);
  let best = Infinity;
  for (let i = 0; i < sorted.length; i++) {
    for (let j = i + 1; j < sorted.length && sorted[j].x - sorted[i].x < best; j++) {
      best = Math.min(best, dist(sorted[i], sorted[j]));
    }
  }
  return best;
}

describe('radialLayout', () => {
  it('põe cada zettel no anel da distância até a raiz', () => {
    const out = radialLayout({ ids: ['a', 'b', 'c'], links: [link('a', 'b'), link('b', 'c')], roots: ['a'] });
    const [a, b, c] = ['a', 'b', 'c'].map((id) => out.get(id)!);
    expect(a.parent).toBeNull();
    expect(b.parent).toBe('a');
    expect(c.parent).toBe('b');
    expect(dist(a, c)).toBeGreaterThan(dist(a, b));
  });

  it('divide um grupo entre as raízes mais próximas', () => {
    const links = [link('r1', 'a'), link('a', 'b'), link('b', 'r2')];
    const out = radialLayout({ ids: ['r1', 'r2', 'a', 'b'], links, roots: ['r1', 'r2'] });
    expect(out.get('a')!.root).toBe('r1');
    expect(out.get('b')!.root).toBe('r2');
    expect(out.get('b')!.parent).toBe('r2');
  });

  it('usa o mais ligado como raiz quando não há regra', () => {
    const links = [link('b', 'a'), link('b', 'c')];
    const out = radialLayout({ ids: ['a', 'b', 'c'], links, roots: [] });
    expect(out.get('a')!.root).toBe('b');
  });

  it('prefere o pai declarado', () => {
    const links = [link('r', 'p'), link('r', 'q'), link('p', 'x'), link('q', 'y'), link('q', 'x'), link('x', 'p', 'parent-ref')];
    const out = radialLayout({ ids: ['r', 'p', 'q', 'x', 'y'], links, roots: ['r'] });
    expect(out.get('x')!.parent).toBe('p');
  });

  it('dá fatia maior ao ramo maior', () => {
    const big = ['b1', 'b2', 'b3', 'b4', 'b5', 'b6'];
    const links = [link('r', 'big'), link('r', 'small'), ...big.map((b) => link('big', b)), link('small', 's1')];
    const out = radialLayout({ ids: ['r', 'big', 'small', 's1', ...big], links, roots: ['r'] });
    const angles = big.map((id) => Math.atan2(out.get(id)!.y - out.get('r')!.y, out.get(id)!.x - out.get('r')!.x));
    // 6 das 7 folhas: os filhos do ramo grande se espalham por mais de meia volta.
    const turn = angles.map((a) => (a + Math.PI * 2) % (Math.PI * 2));
    expect(Math.max(...turn) - Math.min(...turn)).toBeGreaterThan(Math.PI);
  });

  it('separa ilhas e deixa avulsos abaixo delas', () => {
    const links = [link('a', 'b'), link('c', 'd')];
    const out = radialLayout({ ids: ['a', 'b', 'c', 'd', 'solo'], links, roots: ['a', 'c'] });
    expect(dist(out.get('a')!, out.get('c')!)).toBeGreaterThanOrEqual(ISLAND_GAP);
    expect(out.get('solo')!.root).toBeNull();
    expect(out.get('solo')!.y).toBeGreaterThan(Math.max(out.get('b')!.y, out.get('d')!.y));
  });

  it('respeita a separação mínima e é determinístico', () => {
    const data = synthetic(600, 4);
    const a = radialLayout(data);
    const b = radialLayout({
      ids: [...data.ids].reverse(),
      links: [...data.links].reverse(),
      roots: data.roots,
    });
    expect(a.size).toBe(600);
    expect([...a]).toEqual([...b]);
    expect(closestPair([...a.values()])).toBeGreaterThan(MIN_SEP * 0.95);
  });

  it('aguenta 10 mil zettels e milhares de grupos pequenos', () => {
    const big = synthetic(10_000, 3);
    expect(radialLayout(big).size).toBe(10_000);
    const pairs = synthetic(4_000, 2_000);
    expect(radialLayout(pairs).size).toBe(4_000);
  });
});
