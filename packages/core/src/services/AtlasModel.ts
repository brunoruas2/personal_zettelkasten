import type { Link } from '../models/Link';

/**
 * Quem mora onde no Mapa: cluster (aba) → ilha → cidade. Função pura sobre o
 * índice, os links e a ordem das citações no corpo das trilhas. Cada zettel
 * aparece uma vez: como aba, como nome de ilha ou como cidade.
 */

/** Slugs do AZM com papel no mapa. */
export const CLUSTER_SLUG = 'cluster';
export const TRAIL_SLUG = 'trilha';
/** Descendentes para uma nota fora de trilha ganhar ilha própria. */
export const FAMILY_MIN = 7;
/** Cidades por ilha de notas soltas (o relaxamento é quadrático). */
export const LOOSE_MAX = 120;
/** Notas soltas mapeadas na aba "Sem cluster". */
export const UNCLUSTERED_MAX = 600;
/** Citações para um capítulo valer como seção da trilha. */
const SECTION_MIN = 3;
/** Aba das notas sem cluster. */
export const NO_CLUSTER = 'none';

export interface AtlasInput {
  zettels: { id: string; title: string }[];
  links: Link[];
  /** Slug do tipo de cada zettel tipado. */
  typeOf: (id: string) => string | undefined;
  /** Raízes das regras de cor: valem como cluster enquanto não tiverem tipo. */
  ruleRoots: string[];
  /** Citações (links comuns) na ordem do corpo; sem entrada, usa a ordem do título. */
  order: Map<string, string[]>;
}

export type IslandKind = 'trail' | 'family' | 'loose';

/** Cidade com pai na mesma ilha. */
export interface AtlasChild {
  id: string;
  parent: string;
}

export interface AtlasIsland {
  /** `i:<root>` para trilha e família; as soltas ganham a chave final em `splitLoose`. */
  key: string;
  kind: IslandKind;
  /** Zettel que dá nome à ilha; `null` nas soltas. */
  root: string | null;
  /** Cidades sem pai na ilha, em ordem (na trilha, a estrada). */
  trunk: string[];
  /** Filhos em ordem de nascimento: o pai sempre vem antes. */
  children: AtlasChild[];
}

export interface AtlasCluster {
  /** Id do zettel do cluster ou `NO_CLUSTER`. */
  id: string;
  title: string;
  islands: AtlasIsland[];
  /** Notas soltas que passaram do limite da aba "Sem cluster". */
  omitted: number;
}

export interface Atlas {
  clusters: AtlasCluster[];
  /** Conexões distintas de cada zettel, em qualquer direção e ilha. */
  degree: Map<string, number>;
  /** Zettels cuja ordem no corpo importa (trilhas e as seções delas). */
  ordered: string[];
}

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function append<K, V>(m: Map<K, V[]>, k: K, v: V): void {
  const l = m.get(k);
  if (l) l.push(v);
  else m.set(k, [v]);
}

export function buildAtlas({ zettels, links, typeOf, ruleRoots, order }: AtlasInput): Atlas {
  const title = new Map(zettels.map((z) => [z.id, z.title]));
  const ids = zettels.map((z) => z.id).sort(byText);
  const near = new Map<string, Set<string>>(ids.map((id) => [id, new Set<string>()]));
  const cites = new Map<string, Set<string>>(ids.map((id) => [id, new Set<string>()]));
  const parents = new Map<string, string[]>();
  for (const l of links) {
    if (l.sourceId === l.targetId || !near.has(l.sourceId) || !near.has(l.targetId)) continue;
    near.get(l.sourceId)!.add(l.targetId);
    near.get(l.targetId)!.add(l.sourceId);
    if (l.type === 'parent-ref') append(parents, l.sourceId, l.targetId);
    else cites.get(l.sourceId)!.add(l.targetId);
  }
  for (const p of parents.values()) p.sort(byText);
  const deg = (id: string) => near.get(id)!.size;

  const clusterIds = new Set(ids.filter((id) => typeOf(id) === CLUSTER_SLUG));
  for (const id of ruleRoots) if (near.has(id) && typeOf(id) === undefined) clusterIds.add(id);
  const isTrail = (id: string) => typeOf(id) === TRAIL_SLUG;
  const trails = ids.filter(isTrail);

  /** Citações de um zettel na ordem do corpo (as que faltarem nela, por título). */
  const cited = (id: string): string[] => {
    const all = cites.get(id)!;
    const first = [...new Set(order.get(id) ?? [])].filter((t) => all.has(t));
    const seen = new Set(first);
    const rest = [...all].filter((t) => !seen.has(t));
    rest.sort((a, b) => title.get(a)!.localeCompare(title.get(b)!, 'pt-BR', { numeric: true }) || byText(a, b));
    return first.concat(rest);
  };

  // `depth` existe = já tem lugar. Clusters e trilhas são âncoras.
  const parentOf = new Map<string, string>();
  const depth = new Map<string, number>();
  const free = (id: string) => !depth.has(id);
  const place = (id: string, parent: string) => {
    parentOf.set(id, parent);
    depth.set(id, depth.get(parent)! + 1);
  };
  for (const c of clusterIds) depth.set(c, 0);
  for (const t of trails) depth.set(t, 1);

  // Capítulos. Nota que declara outra trilha como pai fica com a declarada.
  const trunkOf = new Map<string, string[]>();
  const ordered: string[] = [];
  const belongs = (t: string, id: string) => {
    const p = parents.get(id) ?? [];
    return p.includes(t) || !p.some((x) => x !== t && isTrail(x));
  };
  for (const t of trails) {
    ordered.push(t);
    const direct = cited(t).filter((id) => free(id) && belongs(t, id));
    const listed = new Set(direct);
    const own = (s: string) => cited(s).filter((id) => free(id) && !listed.has(id) && belongs(t, id));
    // Trilha organizada por hub notes: a estrada entra em cada uma. Um capítulo
    // isolado dividido em conceitos não é seção: os conceitos ficam em volta dele.
    const sections = new Set(direct.filter((s) => own(s).length >= SECTION_MIN));
    const split = sections.size * 2 > direct.length;
    const trunk: string[] = [];
    const add = (id: string) => {
      trunk.push(id);
      place(id, t);
    };
    for (const id of direct) {
      add(id);
      if (!split || !sections.has(id)) continue;
      ordered.push(id);
      own(id).forEach(add);
    }
    trunkOf.set(t, trunk);
  }

  // Pai de cada nota restante: `[[^pai]]`; senão a vizinha mais específica.
  const rank = (id: string) => (free(id) ? deg(id) : 1e9 - depth.get(id)!);
  const up = new Map<string, string>();
  for (const id of ids) {
    if (!free(id)) continue;
    const declared = parents.get(id);
    if (declared) {
      const score = (x: string) => (free(x) ? 0 : 1e6 + depth.get(x)! * 1e3) + Math.min(deg(x), 999);
      up.set(id, declared.reduce((a, b) => (score(b) > score(a) ? b : a)));
      continue;
    }
    const above = [...near.get(id)!].filter((x) => rank(x) > deg(id) || (rank(x) === deg(id) && x < id));
    const mine = above.filter((x) => cites.get(id)!.has(x));
    let pool = mine.length ? mine : above;
    // "Cifras IPV" cita "Música": entre as duas, a cifra mora na mais específica.
    const specific = pool.filter((x) => !pool.some((y) => y !== x && (cites.get(y)!.has(x) || parents.get(y)?.includes(x))));
    if (specific.length) pool = specific;
    pool.sort((a, b) => deg(b) - deg(a) || byText(a, b));
    if (pool.length) up.set(id, pool[0]);
  }
  // Ciclo de pais: corta uma aresta de cada.
  const checked = new Set<string>();
  for (const id of ids) {
    const path = new Set<string>();
    let x: string | undefined = id;
    while (x !== undefined && !checked.has(x) && !path.has(x)) {
      path.add(x);
      x = up.get(x);
    }
    if (x !== undefined && path.has(x)) up.delete(x);
    for (const p of path) checked.add(p);
  }

  const kids = new Map<string, string[]>();
  for (const [id, p] of up) append(kids, p, id);
  const settle = (start: string[]) => {
    const queue = [...start];
    for (let q = 0; q < queue.length; q++) {
      for (const k of kids.get(queue[q]) ?? []) {
        if (!free(k)) continue;
        place(k, queue[q]);
        queue.push(k);
      }
    }
  };
  settle([...depth.keys()]);
  // Sobras com ligação a algo já posicionado moram com a vizinha mais funda.
  for (let moved = true; moved; ) {
    moved = false;
    for (const id of ids) {
      if (!free(id)) continue;
      const pool = [...near.get(id)!].filter((x) => !free(x));
      if (!pool.length) continue;
      const mine = (x: string) => Number(cites.get(id)!.has(x));
      pool.sort((a, b) => mine(b) - mine(a) || depth.get(b)! - depth.get(a)! || byText(a, b));
      place(id, pool[0]);
      settle([id]);
      moved = true;
    }
  }

  // Trilha → cluster: pela cadeia de pais; senão o mais perto por qualquer link.
  const homeOf = (t: string): string => {
    const steps = [(id: string) => parents.get(id) ?? [], (id: string) => [...near.get(id)!].sort(byText)];
    for (const step of steps) {
      const seen = new Set([t]);
      const queue = [t];
      for (let q = 0; q < queue.length; q++) {
        for (const x of step(queue[q])) {
          if (clusterIds.has(x)) return x;
          if (seen.has(x)) continue;
          seen.add(x);
          queue.push(x);
        }
      }
    }
    return NO_CLUSTER;
  };

  const childrenOf = new Map<string, string[]>();
  const inTrunk = new Set([...trunkOf.values()].flat());
  /** Notas sem dono: topo da aba "Sem cluster". */
  const tops: string[] = [];
  for (const id of ids) {
    if (clusterIds.has(id) || isTrail(id) || inTrunk.has(id)) continue;
    const p = parentOf.get(id) ?? up.get(id);
    if (p === undefined) tops.push(id);
    else append(childrenOf, p, id);
  }
  /** Descendentes em largura, pai antes do filho. */
  const below = (roots: string[]): AtlasChild[] => {
    const out: AtlasChild[] = [];
    const queue = [...roots];
    for (let q = 0; q < queue.length; q++) {
      for (const id of childrenOf.get(queue[q]) ?? []) {
        out.push({ id, parent: queue[q] });
        queue.push(id);
      }
    }
    return out;
  };

  const build = (cid: string, top: string[], own: string[]): AtlasCluster => {
    const islands: AtlasIsland[] = [];
    let small: { id: string; sub: AtlasChild[] }[] = [];
    let omitted = 0;
    for (const t of own) {
      // Filha da trilha que o corpo não cita entra depois dos capítulos.
      const trunk = trunkOf.get(t)!.concat(childrenOf.get(t) ?? []);
      if (trunk.length) islands.push({ key: `i:${t}`, kind: 'trail', root: t, trunk, children: below(trunk) });
      // Trilha ainda sem capítulo: uma cidade, até ganhar o primeiro.
      else small.push({ id: t, sub: [] });
    }
    for (const id of top) {
      const sub = below([id]);
      if (sub.length < FAMILY_MIN) {
        small.push({ id, sub });
        continue;
      }
      const trunk = childrenOf.get(id)!;
      islands.push({ key: `i:${id}`, kind: 'family', root: id, trunk, children: below(trunk) });
    }
    if (cid === NO_CLUSTER) {
      // Ids são cronológicos: ficam as mais recentes.
      let room = UNCLUSTERED_MAX;
      small = small
        .sort((a, b) => byText(b.id, a.id))
        .filter((s) => {
          const n = s.sub.length + 1;
          if (n > room) {
            omitted += n;
            return false;
          }
          room -= n;
          return true;
        });
    }
    if (small.length) {
      small.sort((a, b) => byText(a.id, b.id));
      const trunk = small.map((s) => s.id);
      islands.push({ key: `l:${cid}`, kind: 'loose', root: null, trunk, children: small.flatMap((s) => s.sub) });
    }
    const name = cid === NO_CLUSTER ? 'Sem cluster' : title.get(cid)!.trim() || 'Sem título';
    return { id: cid, title: name, islands, omitted };
  };

  const trailsOf = new Map<string, string[]>();
  for (const t of trails) append(trailsOf, homeOf(t), t);
  const clusters = [...clusterIds]
    .sort((a, b) => title.get(a)!.localeCompare(title.get(b)!, 'pt-BR') || byText(a, b))
    .map((c) => build(c, childrenOf.get(c) ?? [], trailsOf.get(c) ?? []));
  const rest = build(NO_CLUSTER, tops, trailsOf.get(NO_CLUSTER) ?? []);
  if (rest.islands.length) clusters.push(rest);

  return { clusters, degree: new Map(ids.map((id) => [id, deg(id)])), ordered };
}

/**
 * Divide a ilha solta em ilhas de até `LOOSE_MAX` cidades. Quem já tem lugar
 * gravado (`stored`) fica na ilha em que está; os novos vão para a primeira com vaga.
 */
export function splitLoose(island: AtlasIsland, stored: (key: string) => Record<string, unknown> | undefined): AtlasIsland[] {
  const sub = new Map<string, AtlasChild[]>(island.trunk.map((id) => [id, []]));
  const topOf = new Map<string, string>(island.trunk.map((id) => [id, id]));
  for (const c of island.children) {
    const t = topOf.get(c.parent)!;
    topOf.set(c.id, t);
    sub.get(t)!.push(c);
  }
  const home = new Map<string, number>();
  for (let n = 0, cities = stored(`${island.key}:0`); cities; cities = stored(`${island.key}:${++n}`)) {
    for (const id of Object.keys(cities)) if (!home.has(id)) home.set(id, n);
  }
  const out: AtlasIsland[] = [];
  const at = (n: number) => (out[n] ??= { ...island, key: `${island.key}:${n}`, trunk: [], children: [] });
  const size = (n: number) => (out[n] ? out[n].trunk.length + out[n].children.length : 0);
  const add = (n: number, id: string) => {
    at(n).trunk.push(id);
    at(n).children.push(...sub.get(id)!);
  };
  const fresh: string[] = [];
  for (const id of island.trunk) {
    const n = home.get(id);
    if (n === undefined) fresh.push(id);
    else add(n, id);
  }
  for (const id of fresh) {
    let n = 0;
    while (size(n) > 0 && size(n) + sub.get(id)!.length + 1 > LOOSE_MAX) n++;
    add(n, id);
  }
  return out.filter(Boolean);
}
