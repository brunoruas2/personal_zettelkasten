import { describe, expect, it } from 'vitest';
import type { AtlasIsland } from './AtlasModel';
import { islandGeometry, islandRoads } from './IslandGeometry';
import {
  citiesOf,
  cityRadius,
  driftIslands,
  findHome,
  islandBody,
  islandDiff,
  reconcileIsland,
  toIslandData,
  withoutDeleted,
  type City,
  type IslandBody,
} from './IslandLayout';

const make = (n: number, kind: AtlasIsland['kind'] = 'trail', key = 'i:t'): AtlasIsland => ({
  key,
  kind,
  root: 't',
  trunk: Array.from({ length: n }, (_, i) => `n${i}`),
  children: [],
});
const worstOverlap = (cities: City[]) => {
  let m = 0;
  cities.forEach((a, i) =>
    cities.slice(i + 1).forEach((b) => {
      m = Math.max(m, cityRadius(a.deg) + cityRadius(b.deg) - Math.hypot(a.x - b.x, a.y - b.y));
    }),
  );
  return m;
};

describe('reconcileIsland', () => {
  it('gera o mesmo desenho para a mesma entrada, sem sobreposição', () => {
    const degree = (id: string) => (id === 'n7' ? 20 : 2);
    const a = reconcileIsland(make(40), degree, null);
    expect(reconcileIsland(make(40), degree, null).cities).toEqual(a.cities);
    expect(worstOverlap(a.cities)).toBeLessThan(0.5);
  });

  it('sem mudança nos links, nada muda', () => {
    const isle = make(30);
    const data = toIslandData(reconcileIsland(isle, () => 3, null).cities, 0, 0);
    const again = reconcileIsland(isle, () => 3, data);
    expect(again.changed).toBe(false);
    expect(toIslandData(again.cities, 0, 0)).toEqual(data);
  });

  it.each(['n0', 'n12', 'n29'])('filho de %s nasce fora: o pai não encolhe e poucas vizinhas andam', (parent) => {
    const isle = make(30);
    const data = toIslandData(reconcileIsland(isle, () => 2, null).cities, 0, 0);
    const base = citiesOf(data);
    const degree = (id: string) => (id === parent ? 3 : id === 'novo' ? 1 : 2);
    const r = reconcileIsland({ ...isle, children: [{ id: 'novo', parent }] }, degree, data);
    expect(r.born).toEqual(['novo']);
    expect(r.grew).toEqual([parent]);
    expect(worstOverlap(r.cities)).toBeLessThan(0.5);
    const i = base.findIndex((c) => c.id === parent);
    expect(islandGeometry(isle.key, r.cities).areas[i]).toBeGreaterThan(islandGeometry(isle.key, base).areas[i]);
    const moved = base.filter((c, k) => Math.hypot(c.x - r.cities[k].x, c.y - r.cities[k].y) > 3);
    expect(moved.length).toBeLessThan(15);
  });

  it('apagar uma nota remove só a cidade dela', () => {
    const isle = make(12);
    const data = toIslandData(reconcileIsland(isle, () => 2, null).cities, 0, 0);
    const r = reconcileIsland({ ...isle, trunk: isle.trunk.filter((id) => id !== 'n5') }, () => 2, data);
    expect(r.changed).toBe(true);
    expect(r.cities).toHaveLength(11);
    // Zettel que ainda não chegou a este aparelho não dispara gravação.
    const early = reconcileIsland({ ...isle, trunk: isle.trunk.filter((id) => id !== 'n5') }, () => 2, data, (id) => id !== 'n5');
    expect(early.changed).toBe(false);
    for (const c of r.cities) expect([c.x, c.y]).toEqual(data.c[c.id].slice(0, 2));
  });

  it('150 filhos em três cidades não se atropelam', () => {
    const isle = make(7);
    let data = toIslandData(reconcileIsland(isle, () => 2, null).cities, 0, 0);
    const children: AtlasIsland['children'] = [];
    for (let n = 0; n < 150; n += 10) {
      for (let k = n; k < n + 10; k++) children.push({ id: `k${k}`, parent: `n${k % 3}` });
      const own = (id: string) => children.filter((c) => c.parent === id).length;
      data = toIslandData(reconcileIsland({ ...isle, children }, (id) => own(id) + 1, data).cities, 0, 0);
    }
    const cities = citiesOf(data);
    expect(cities).toHaveLength(157);
    expect(worstOverlap(cities)).toBeLessThan(1);
    expect(Math.min(...islandGeometry(isle.key, cities).areas)).toBeGreaterThan(40);
  }, 30_000);
});

describe('geometria e arquipélago', () => {
  it('cada cidade tem território e a estrada liga os capítulos', () => {
    const isle = { ...make(9), children: [{ id: 'f', parent: 'n3' }] };
    const { cities } = reconcileIsland(isle, () => 2, null);
    const g = islandGeometry(isle.key, cities);
    expect(g.cells.every((d) => d.startsWith('M') && d.endsWith('Z'))).toBe(true);
    expect(g.land + g.shallow + g.deep + g.cells.join('')).not.toMatch(/NaN|Infinity/);
    expect(islandRoads(isle, cities).match(/M/g)).toHaveLength(2);
    expect(islandRoads({ ...isle, kind: 'family' }, cities).match(/M/g)).toHaveLength(1);
  });

  it('ilhas não se tocam, nem depois de uma encostar na outra', () => {
    const bodies: IslandBody[] = [];
    for (let k = 0; k < 6; k++) {
      const { cities } = reconcileIsland(make(10 + k * 6, 'trail', `i:${k}`), () => 2, null);
      const b = islandBody(cities, 0, 0);
      Object.assign(b, findHome(b, bodies));
      bodies.push(b);
    }
    bodies[3].x = bodies[4].x;
    bodies[3].y = bodies[4].y;
    driftIslands(bodies);
    let closest = Infinity;
    bodies.forEach((a, i) =>
      bodies.slice(i + 1).forEach((b) => {
        for (const p of a.circles)
          for (const q of b.circles)
            closest = Math.min(closest, Math.hypot(p[0] + a.x - q[0] - b.x, p[1] + a.y - q[1] - b.y) - p[2] - q[2]);
      }),
    );
    expect(closest).toBeGreaterThan(38);
  });
});

describe('islandDiff', () => {
  const city = (id: string, deg = 1, x = 0): City => ({ id, x, y: 0, deg });

  it('separa quem entrou, saiu, ganhou e perdeu conexão', () => {
    const before = [city('sai'), city('ganha', 2), city('perde', 3), city('igual')];
    const after = [city('ganha', 3), city('perde', 2), city('igual'), city('entra')];
    expect(islandDiff(before, after)).toEqual({ born: ['entra'], left: ['sai'], grew: ['ganha'], lost: ['perde'] });
  });

  it('ligar e desligar em seguida não deixa saldo, mesmo com cidades empurradas', () => {
    const island = { ...make(6), children: [{ id: 'x', parent: 'n2' }] };
    const linked = (id: string) => (id === 'n2' ? 3 : 2);
    const start = reconcileIsland(make(6), () => 2, null).cities;
    const on = reconcileIsland(island, linked, toIslandData(start, 0, 0)).cities;
    expect(islandDiff(start, on)).toEqual({ born: ['x'], left: [], grew: ['n2'], lost: [] });
    const off = reconcileIsland(make(6), () => 2, toIslandData(on, 0, 0)).cities;
    expect(islandDiff(on, off)).toEqual({ born: [], left: ['x'], grew: [], lost: ['n2'] });
    expect(islandDiff(start, off)).toBeNull();
  });

  it('ilha nova: todas entraram', () => {
    expect(islandDiff([], [city('a'), city('b')])?.born).toEqual(['a', 'b']);
  });

  it('nota apagada não conta, nem a conexão que ela levou', () => {
    const before = [city('apagada'), city('pai', 3), city('outra')];
    const after = [city('pai', 2)];
    const known = (id: string) => id !== 'apagada';
    // `outra` saiu de fato; o pai só perdeu a conexão com a apagada.
    expect(islandDiff(withoutDeleted(before, after, known), after)).toEqual({ born: [], left: ['outra'], grew: [], lost: [] });
  });
});
