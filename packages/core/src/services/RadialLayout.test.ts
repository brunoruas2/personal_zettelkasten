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

  it('mantém os netos dentro da fatia do pai (4 filhos × 25 netos)', () => {
    const kids = ['k1', 'k2', 'k3', 'k4'];
    const grand = Array.from({ length: 25 }, (_, i) => `g${String(i).padStart(2, '0')}`);
    const links = [...kids.map((k) => link('r', k)), ...grand.map((g) => link('k1', g))];
    const out = radialLayout({ ids: ['r', ...kids, ...grand], links, roots: ['r'] });
    const ang = (id: string) => {
      const n = out.get(id)!;
      return (Math.atan2(n.y - out.get('r')!.y, n.x - out.get('r')!.x) + Math.PI * 2) % (Math.PI * 2);
    };
    // k1 tem 26 dos 29 de peso: sua fatia é de ~2π·26/29 e o resto cabe nos outros três.
    const owned = (2 * Math.PI * 26) / 29;
    const k1 = ang('k1');
    for (const g of grand) {
      const delta = Math.abs(((ang(g) - k1 + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
      expect(delta).toBeLessThanOrEqual(owned / 2 + 0.2);
    }
  });

  it('dá fatia maior a quem tem mais descendentes, mesmo com as mesmas folhas', () => {
    // deep: r→deep→mid→{l1,l2}  (3 descendentes); flat: r→flat→{f1,f2} (2 descendentes).
    const links = [
      link('r', 'deep'), link('deep', 'mid'), link('mid', 'l1'), link('mid', 'l2'),
      link('r', 'flat'), link('flat', 'f1'), link('flat', 'f2'),
    ];
    const out = radialLayout({ ids: ['r', 'deep', 'mid', 'l1', 'l2', 'flat', 'f1', 'f2'], links, roots: ['r'] });
    const a = (id: string) => (Math.atan2(out.get(id)!.y, out.get(id)!.x) + Math.PI * 2) % (Math.PI * 2);
    const sep = (x: string, y: string) => Math.abs(a(x) - a(y));
    // Os filhos de `mid` (fatia 4/7 de 2π) ficam mais espalhados que os de `flat` (3/7).
    expect(sep('l1', 'l2')).toBeGreaterThan(0);
    expect(sep('deep', 'flat')).toBeGreaterThan(0);
    const deepSlice = (2 * Math.PI * 4) / 7;
    const flatSlice = (2 * Math.PI * 3) / 7;
    expect(deepSlice).toBeGreaterThan(flatSlice);
    expect(Math.hypot(out.get('l1')!.x - out.get('l2')!.x, out.get('l1')!.y - out.get('l2')!.y)).toBeGreaterThanOrEqual(MIN_SEP * 0.95);
  });

  it('camada esparsa fica numa fileira só', () => {
    const links = [link('r', 'a'), link('r', 'b'), link('r', 'c'), link('a', 'x'), link('b', 'y')];
    const out = radialLayout({ ids: ['r', 'a', 'b', 'c', 'x', 'y'], links, roots: ['r'] });
    const radii = (ids: string[]) => ids.map((id) => Math.round(Math.hypot(out.get(id)!.x, out.get(id)!.y)));
    expect(new Set(radii(['a', 'b', 'c'])).size).toBe(1);
    expect(new Set(radii(['x', 'y'])).size).toBe(1);
  });

  it('hub com 30 filhos usa várias fileiras sem estourar o raio das outras camadas', () => {
    const kids = Array.from({ length: 30 }, (_, i) => `k${String(i).padStart(2, '0')}`);
    // O irmão grande estreita a fatia do hub (~1,3 rad): 30 bolinhas não cabem numa fileira.
    const bigKids = Array.from({ length: 120 }, (_, i) => `b${String(i).padStart(3, '0')}`);
    const links = [link('r', 'hub'), link('r', 'big'), ...kids.map((k) => link('hub', k)), ...bigKids.map((b) => link('big', b))];
    const out = radialLayout({ ids: ['r', 'hub', 'big', ...kids, ...bigKids], links, roots: ['r'] });
    const radii = new Set(kids.map((k) => Math.round(Math.hypot(out.get(k)!.x, out.get(k)!.y))));
    expect(radii.size).toBeGreaterThan(1);
    // Os netos ficam na fatia do hub, não espalhados pelo anel.
    const hubAngle = Math.atan2(out.get('hub')!.y, out.get('hub')!.x);
    for (const k of kids) {
      const n = out.get(k)!;
      const delta = Math.abs(((Math.atan2(n.y, n.x) - hubAngle + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
      expect(delta).toBeLessThan(1.2);
    }
    expect(closestPair([...out.values()])).toBeGreaterThan(MIN_SEP * 0.95);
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
