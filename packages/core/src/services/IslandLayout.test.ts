import { describe, expect, it } from 'vitest';
import type { MapIslandData } from '../models/MapIsland';
import type { AtlasIsland } from './AtlasModel';
import { islandGeometry, islandRoads } from './IslandGeometry';
import {
  citiesOf,
  cityRadius,
  driftIslands,
  findHome,
  gatherIslands,
  ISLAND_GAP,
  islandBody,
  islandDiff,
  reconcileIsland,
  toIslandData,
  withoutDeleted,
  type City,
  type IslandBody,
} from './IslandLayout';

const make = (n: number, kind: AtlasIsland['kind'] = 'hub', key = 'i:t'): AtlasIsland => ({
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

  describe('ilha partida', () => {
    /** Fila de cidades encostadas; `xs` diz quais ficaram. */
    const row = (xs: number[]): MapIslandData => ({
      v: 1,
      x: 0,
      y: 0,
      c: Object.fromEntries(xs.map((k) => [`n${k}`, [k * 70, k % 2 ? 6 : 0, 2] as [number, number, number]])),
    });
    const isleOf = (xs: number[]) => ({ ...make(0), trunk: xs.map((k) => `n${k}`) });
    const full = Array.from({ length: 16 }, (_, k) => k);
    const shape = (cities: City[], ids: number[]) =>
      ids.map((k) => {
        const a = cities.find((c) => c.id === `n${ids[0]}`)!;
        const b = cities.find((c) => c.id === `n${k}`)!;
        return [Math.round(b.x - a.x), Math.round(b.y - a.y)];
      });

    it.each([
      ['dois pedaços', [[0, 1, 2, 3, 4, 5], [12, 13, 14]]],
      ['três pedaços', [[0, 1], [5, 6, 7, 8], [13, 14, 15]]],
    ])('%s se juntam sem mudar de forma, uma vez só', (_, groups) => {
      const left = groups.flat();
      const before = citiesOf(row(left));
      const r = reconcileIsland(isleOf(left), () => 2, row(full));
      expect(r.changed).toBe(true);
      expect(r.born).toEqual([]);
      const xs = r.cities.map((c) => c.x).sort((a, b) => a - b);
      xs.slice(1).forEach((x, i) => expect(x - xs[i]).toBeLessThan(80));
      for (const g of groups) expect(shape(r.cities, g)).toEqual(shape(before, g));
      const main = groups.reduce((a, b) => (b.length > a.length ? b : a));
      const at = (list: City[]) => list.find((c) => c.id === `n${main[0]}`)!;
      expect([at(r.cities).x, at(r.cities).y]).toEqual([at(before).x, at(before).y]);
      expect(worstOverlap(r.cities)).toBeLessThan(0.5);
      const again = reconcileIsland(isleOf(left), () => 2, toIslandData(r.cities, 0, 0));
      expect(again.changed).toBe(false);
    });

    it('já gravada partida também se junta', () => {
      const left = [0, 1, 2, 9, 10];
      expect(reconcileIsland(isleOf(left), () => 2, row(left)).changed).toBe(true);
    });

    it('espera as notas que ainda não chegaram', () => {
      const left = [0, 1, 2, 9, 10];
      const known = (id: string) => left.includes(Number(id.slice(1)));
      expect(reconcileIsland(isleOf(left), () => 2, row(full), known).changed).toBe(false);
      expect(reconcileIsland(isleOf(left), () => 2, row(full), known, true).changed).toBe(true);
    });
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
      const { cities } = reconcileIsland(make(10 + k * 6, 'hub', `i:${k}`), () => 2, null);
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

describe('gatherIslands', () => {
  const spread = (n: number, step: number): IslandBody[] =>
    Array.from({ length: n }, (_, k) => {
      const { cities } = reconcileIsland(make(6 + (k % 5) * 3, 'family', `i:g${k}`), () => 2, null);
      return islandBody(cities, Math.cos(k * 2.4) * step * k, Math.sin(k * 2.4) * step * k);
    });
  const gapOf = (a: IslandBody, b: IslandBody) => {
    let m = Infinity;
    for (const p of a.circles)
      for (const q of b.circles) m = Math.min(m, Math.hypot(p[0] + a.x - q[0] - b.x, p[1] + a.y - q[1] - b.y) - p[2] - q[2]);
    return m;
  };

  it('ilhas distantes encostam na folga, sem se tocar, sempre do mesmo jeito', () => {
    const a = spread(8, 900);
    const b = spread(8, 900);
    const big = a.reduce((x, y) => (y.size > x.size ? y : x));
    const home = [big.x, big.y];
    gatherIslands(a);
    gatherIslands(b);
    expect(a).toEqual(b);
    expect([big.x, big.y]).toEqual(home);
    for (const x of a) {
      const near = Math.min(...a.filter((y) => y !== x).map((y) => gapOf(x, y)));
      expect(near).toBeGreaterThan(ISLAND_GAP - 0.01);
      expect(near).toBeLessThan(ISLAND_GAP + 0.01);
    }
  });

  it('quem já está na folga não anda; uma ou nenhuma ilha não quebra', () => {
    const a = spread(2, 900);
    gatherIslands(a);
    const at = a.map((b) => [b.x, b.y]);
    gatherIslands(a);
    a.forEach((b, i) => expect(Math.hypot(b.x - at[i][0], b.y - at[i][1])).toBeLessThan(0.01));
    gatherIslands([]);
    const one = spread(1, 0);
    gatherIslands(one);
    expect([one[0].x, one[0].y]).toEqual([0, 0]);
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
