import { describe, expect, it } from 'vitest';
import type { Link } from '../models/Link';
import { buildAtlas, LOOSE_MAX, NO_CLUSTER, splitLoose, UNCLUSTERED_MAX, type AtlasInput } from './AtlasModel';

const link = (s: string, t: string): Link => ({ sourceId: s, targetId: t });
const up = (s: string, t: string): Link => ({ sourceId: s, targetId: t, type: 'parent-ref' });

function run(links: Link[], types: Record<string, string> = {}, extra: Partial<AtlasInput> = {}, solo: string[] = []) {
  const ids = [...new Set(links.flatMap((l) => [l.sourceId, l.targetId]).concat(Object.keys(types), solo))];
  return buildAtlas({
    zettels: ids.map((id) => ({ id, title: id })),
    links,
    typeOf: (id) => types[id],
    ruleRoots: [],
    order: new Map(),
    ...extra,
  });
}
const cities = (a: ReturnType<typeof run>) =>
  a.clusters.flatMap((c) => c.islands.flatMap((i) => i.trunk.concat(i.children.map((k) => k.id))));

describe('buildAtlas', () => {
  it('segue a ordem do corpo do hub', () => {
    const a = run([up('t', 'c'), link('t', 'a'), link('t', 'b'), link('t', 'z')], { c: 'cluster', t: 'hubnode' }, {
      order: new Map([['t', ['z', 'a', 'b']]]),
    });
    expect(a.clusters).toHaveLength(1);
    expect(a.clusters[0].islands[0]).toMatchObject({ key: 'i:t', kind: 'hub', trunk: ['z', 'a', 'b'] });
  });

  it('hub citado por outro hub tem a própria ilha', () => {
    const links = [up('h0', 'c'), link('h0', 'h1'), link('h0', 'x'), up('h1', 'h0'), link('h1', 'y')];
    const a = run(links, { c: 'cluster', h0: 'hubnode', h1: 'hubnode' });
    expect(a.clusters[0].islands.map((i) => [i.key, i.trunk])).toEqual([['i:h0', ['x']], ['i:h1', ['y']]]);
    expect(a.ordered).toEqual(['h0', 'h1']);
  });

  it('nota em dois hubs mora no que ela declara; senão, no mais antigo', () => {
    const links = [up('h1', 'c'), up('h2', 'c')];
    for (const h of ['h1', 'h2']) links.push(link(h, 'x'), link(h, 'y'));
    links.push(up('x', 'h2'));
    const a = run(links, { c: 'cluster', h1: 'hubnode', h2: 'hubnode' });
    expect(a.clusters[0].islands.map((i) => [i.key, i.trunk])).toEqual([['i:h1', ['y']], ['i:h2', ['x']]]);
  });

  it('o tipo trilha não tem papel especial', () => {
    const a = run([up('t', 'c'), link('t', 'a')], { c: 'cluster', t: 'trilha' });
    expect(a.clusters[0].islands.map((i) => i.kind)).toEqual(['loose']);
    expect(a.ordered).toEqual([]);
  });

  it('nota citada pelo hub guarda as filhas em volta dela', () => {
    const links = [up('t', 'c'), link('t', 'a'), link('t', 'b'), link('t', 'd')];
    for (const n of [1, 2, 3]) links.push(link('a', `k${n}`), up(`k${n}`, 'a'));
    const i = run(links, { c: 'cluster', t: 'hubnode' }).clusters[0].islands[0];
    expect(i.trunk).toEqual(['a', 'b', 'd']);
    expect(i.children.map((k) => k.parent)).toEqual(['a', 'a', 'a']);
  });

  it('cifra que cita a coleção e o cluster mora na coleção', () => {
    const links = [link('cifras', 'musica')];
    for (let n = 0; n < 9; n++) links.push(link(`s${n}`, 'musica'), link(`s${n}`, 'cifras'));
    const a = run(links, { musica: 'cluster' });
    expect(a.clusters[0].islands.map((i) => [i.key, i.kind, i.trunk.length])).toEqual([['i:cifras', 'family', 9]]);
  });

  it('família pequena fica em "Soltas"', () => {
    const a = run([up('x', 'c'), up('y', 'x')], { c: 'cluster' });
    expect(a.clusters[0].islands).toEqual([
      { key: 'l:c', kind: 'loose', root: null, trunk: ['x'], children: [{ id: 'y', parent: 'x' }] },
    ]);
  });

  it('ciclo de pais não trava e cada nota aparece uma vez', () => {
    const a = run([up('a', 'b'), up('b', 'a'), up('x', 'y'), up('y', 'z'), up('z', 'x'), link('z', 'c')], { c: 'cluster' });
    expect(cities(a).sort()).toEqual(['a', 'b', 'x', 'y', 'z']);
  });

  it('numa base qualquer, todas as notas aparecem uma única vez', () => {
    const links: Link[] = [];
    for (let n = 1; n < 300; n++) {
      const t = (n * 7919 + 13) % 300;
      links.push(n % 3 ? link(`n${n}`, `n${t % n}`) : up(`n${n}`, `n${t}`));
    }
    const a = run(links, { n1: 'cluster', n2: 'cluster', n3: 'hubnode', n4: 'hubnode' }, {}, ['solta']);
    const names = a.clusters.flatMap((c) => [c.id, ...c.islands.map((i) => i.root)]).filter((x) => x && x !== NO_CLUSTER);
    const seen = cities(a).concat(names as string[]).sort();
    const ids = [...new Set(links.flatMap((l) => [l.sourceId, l.targetId]).concat('solta'))].sort();
    expect(seen).toEqual(ids);
  });

  it('o pai sempre nasce antes do filho', () => {
    const links = [up('b', 'a'), up('c', 'b'), up('d', 'c'), up('a', 'x')];
    const i = run(links, { x: 'cluster' }).clusters[0].islands[0];
    const born = new Set(i.trunk);
    for (const c of i.children) {
      expect(born.has(c.parent)).toBe(true);
      born.add(c.id);
    }
  });

  it('raiz de regra de cor vale como cluster só enquanto não tem tipo', () => {
    const links = [up('a', 'r')];
    expect(run(links, {}, { ruleRoots: ['r'] }).clusters.map((c) => c.id)).toEqual(['r']);
    expect(run(links, { r: 'conteudo' }, { ruleRoots: ['r'] }).clusters.map((c) => c.id)).toEqual([NO_CLUSTER]);
  });

  it('hub dentro de coleção sobe até o cluster', () => {
    const a = run([up('t', 'col'), up('col', 'c'), link('t', 'x')], { c: 'cluster', t: 'hubnode' });
    expect(a.clusters).toHaveLength(1);
    expect(a.clusters[0].islands.map((i) => i.key)).toEqual(['i:t', 'l:c']);
  });

  it('hub sem nota aparece como cidade solta', () => {
    const a = run([up('t', 'c')], { c: 'cluster', t: 'hubnode' });
    expect(a.clusters[0].islands).toEqual([{ key: 'l:c', kind: 'loose', root: null, trunk: ['t'], children: [] }]);
  });

  it('a aba "Sem cluster" fica com as mais recentes', () => {
    const solo = Array.from({ length: UNCLUSTERED_MAX + 5 }, (_, i) => `z${String(i).padStart(4, '0')}`);
    const c = run([], {}, {}, solo).clusters[0];
    expect(c.omitted).toBe(5);
    expect(c.islands[0].trunk[0]).toBe('z0005');
  });
});

describe('splitLoose', () => {
  it('divide e mantém quem já tem lugar', () => {
    const trunk = Array.from({ length: LOOSE_MAX + 10 }, (_, i) => `n${i}`);
    const island = { key: 'l:c', kind: 'loose' as const, root: null, trunk, children: [] };
    const first = splitLoose(island, () => undefined);
    expect(first.map((i) => i.trunk.length)).toEqual([LOOSE_MAX, 10]);
    const saved = new Map(first.map((i) => [i.key, Object.fromEntries(i.trunk.map((id) => [id, 1]))]));
    const again = splitLoose({ ...island, trunk: ['novo', ...trunk] }, (k) => saved.get(k));
    expect(again[0].trunk).toEqual(first[0].trunk);
    expect(again[1].trunk).toContain('novo');
  });
});

describe('fontes e referências', () => {
  const src = (s: string, t: string): Link => ({ sourceId: s, targetId: t, type: 'source-ref' });
  // livro → hub → cluster: o hub cita o livro com link comum.
  const book = [up('t', 'cc'), link('t', 'livro'), up('livro', 't'), link('livro', 'cap'), up('cap', 'livro')];
  const types = { cc: 'cluster', zz: 'cluster', t: 'hubnode', livro: 'referencia', cap: 'referencia' };
  const family = Array.from({ length: 7 }, (_, n) => up(`f${n}`, 'raiz'));
  const tab = (a: ReturnType<typeof run>, id: string) => a.clusters.find((c) => c.id === id)!;

  it('referência não aparece nem conta no grau', () => {
    const a = run([...book, link('t', 'x'), link('x', 'cap')], types);
    expect(cities(a)).toEqual(['x']);
    expect(a.degree.get('x')).toBe(1);
    expect(a.degree.has('livro')).toBe(false);
  });

  it('família de átomos forma ilha na aba da fonte', () => {
    const a = run([...book, ...family, src('f3', 'cap')], types);
    expect(tab(a, 'cc').islands.find((i) => i.kind === 'family')).toMatchObject({ key: 'i:raiz' });
    expect(tab(a, NO_CLUSTER)).toBeUndefined();
  });

  it('átomo só com fonte fica em "Soltas" do cluster dela', () => {
    const a = run([...book, src('atomo', 'cap')], types);
    expect(tab(a, 'cc').islands.find((i) => i.kind === 'loose')!.trunk).toContain('atomo');
    expect(a.degree.get('atomo')).toBe(0);
  });

  it('pai declarado vence a fonte', () => {
    const a = run([...book, up('pai', 'zz'), up('atomo', 'pai'), src('atomo', 'cap')], types);
    expect(tab(a, 'zz').islands[0].children).toEqual([{ id: 'atomo', parent: 'pai' }]);
  });

  it('a fonte mais citada escolhe a aba; empate vai para o menor id', () => {
    const other = [up('artigo', 'zz')];
    const t2 = { ...types, artigo: 'referencia' };
    expect(tab(run([...book, ...other, up('b', 'a'), src('a', 'artigo'), src('b', 'artigo'), src('b', 'cap')], t2), 'zz').islands).toHaveLength(1);
    expect(tab(run([...book, ...other, src('a', 'artigo'), src('a', 'cap')], t2), 'zz').islands).toHaveLength(0);
  });

  it('fonte que não é referência mantém lugar e tamanho', () => {
    const base = [up('t', 'cc'), link('t', 'cap2'), link('t', 'cap3')];
    const ty = { cc: 'cluster', t: 'hubnode' };
    const before = run(base, ty);
    const after = run([...base, ...Array.from({ length: 20 }, (_, n) => src(`a${n}`, 'cap2'))], ty);
    expect(after.degree.get('cap2')).toBe(before.degree.get('cap2'));
    expect(after.clusters[0].islands[0]).toEqual(before.clusters[0].islands[0]);
  });
});
