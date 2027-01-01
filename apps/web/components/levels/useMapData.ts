'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  buildAtlas,
  citiesOf,
  CLUSTER_SLUG,
  findHome,
  isBodyStale,
  islandBody,
  NO_CLUSTER,
  parseLinks,
  reconcileIsland,
  splitLoose,
  toIslandData,
  TRAIL_SLUG,
  type Atlas,
  type AtlasChild,
  type AtlasCluster,
  type AtlasIsland,
  type City,
  type IslandBody,
  REFERENCE_SLUG,
  type IslandKind,
  type MapIslandData,
  type ZettelMeta,
} from '@zettelkasten/core';
import { useZettelStore } from '../../store/useZettelStore';
import { useTypesStore } from '../../store/useTypesStore';
import { useLevelsStore } from '../../store/useLevelsStore';
import { useIslandsStore } from '../../store/useIslandsStore';
import { originOf, useAtlasStore, type IslandChange, type Origin } from '../../store/useAtlasStore';
import { saveIslands } from '../../lib/islandSync';

/** Ilha pronta para desenhar. `x`/`y` = posição-base gravada (sem a deriva). */
export interface IslandView {
  key: string;
  kind: IslandKind;
  root: string | null;
  title: string;
  color: string;
  trunk: string[];
  children: AtlasChild[];
  cities: City[];
  x: number;
  y: number;
  /** Meia largura do nome, no mundo. */
  half: number;
}

export interface ClusterView {
  id: string;
  title: string;
  /** Cor da regra de cor do cluster, se houver. */
  color: string | null;
  islands: IslandView[];
  /** Cidades que a aba deve ter, mesmo as que ainda não foram desenhadas. */
  total: number;
  omitted: number;
}

/**
 * Dados do Mapa: um arquipélago por cluster. O atlas (quem mora onde) só é
 * refeito quando ids, títulos, links, tipos, regras ou a ordem dos capítulos
 * mudam. As posições vêm das ilhas gravadas.
 */
export interface MapData {
  clusters: ClusterView[];
  /** Aba de cada zettel mapeado (cidades, ilhas e clusters). */
  tabOf: Map<string, string>;
  /** Cor da ilha do zettel; ausente = cor padrão. */
  colorOf: Map<string, string>;
  /** Onde a nota mora: a ilha ou, se ela não tem nome ou é a própria nota, o cluster. Ausente = sem cluster. */
  placeOf: Map<string, Place>;
  /** Tipos, ilhas e tags ocultas já lidos: o atlas é confiável. */
  ready: boolean;
}

export interface Place {
  name: string;
  color: string;
}

/** Cores das ilhas sem regra. Sem ciano, âmbar nem magenta: são reservadas. */
const ISLAND_COLORS = ['#39ff88', '#b18cff', '#5aa2ff', '#ff6b6b', '#c3f53c', '#e8d9a0', '#8f9bff', '#4fd1a5'];
const LOOSE_COLOR = '#7fb0c0';
const LOOSE_TITLE = 'Sem trilha';
const LABEL_CHARS = 28;

function idle(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof requestIdleCallback === 'function') requestIdleCallback(() => resolve(), { timeout: 200 });
    else setTimeout(resolve, 16);
  });
}

const cityCache = new WeakMap<MapIslandData, City[]>();

/** Cidades gravadas que ainda moram na ilha. O mesmo array enquanto nada muda. */
function storedCities(data: MapIslandData, island: AtlasIsland): City[] {
  let all = cityCache.get(data);
  if (!all) cityCache.set(data, (all = citiesOf(data)));
  const mine = new Set(island.trunk.concat(island.children.map((c) => c.id)));
  return all.every((c) => mine.has(c.id)) ? all : all.filter((c) => mine.has(c.id));
}

function islandsOf(cluster: AtlasCluster, get: (key: string) => MapIslandData | undefined): AtlasIsland[] {
  return cluster.islands.flatMap((i) => (i.kind === 'loose' ? splitLoose(i, (k) => get(k)?.c) : [i]));
}

const labelHalf = (title: string) => Math.max(60, Math.min(LABEL_CHARS, title.length) * 5.5 + 24);

/** Citações do corpo de uma trilha, na ordem, com a versão do corpo lido. */
interface Cited {
  version: string;
  titles: string[];
  /** O corpo lido é o atual (não o de antes de um pull). */
  fresh: boolean;
}

const versionOf = (z: ZettelMeta) => `${z.bodyAt}:${z.updatedAt}`;

/** Nota criada há menos que isto "nasce" na ilha; mais antiga, "entra" ou "vem de" outra. */
const NEWBORN_MS = 10 * 60_000;

/** Ids da última rodada e se alguma nota sumiu desde a última rodada completa. */
let lastKnown: Set<string> | null = null;
let deletion = false;

/** Uma rodada de reconciliação por vez: a próxima lê o que a anterior gravou. */
let queue: Promise<void> = Promise.resolve();

export function useMapData(): MapData {
  const zettels = useZettelStore((s) => s.zettels);
  const links = useZettelStore((s) => s.links);
  const excludedTags = useZettelStore((s) => s.graphExcludedTags);
  const rules = useZettelStore((s) => s.graphNodeColors);
  const isLoading = useZettelStore((s) => s.isLoading);
  const settingsReady = useZettelStore((s) => s.graphSettingsReady);
  const typesReady = useTypesStore((s) => s.ready);
  const assignments = useTypesStore((s) => s.assignments);
  const typeById = useTypesStore((s) => s.typeById);
  const islandsReady = useIslandsStore((s) => s.ready);
  const islands = useIslandsStore((s) => s.islands);
  const remoteVersion = useIslandsStore((s) => s.remoteVersion);
  const tab = useAtlasStore((s) => s.tab);
  const open = useLevelsStore((s) => s.level !== 'focus');

  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    if (!isLoading) setLoaded(true);
  }, [isLoading]);
  const ready = loaded && settingsReady && typesReady && islandsReady;

  const visible = useMemo(() => {
    if (!excludedTags.length) return zettels;
    const excluded = new Set(excludedTags);
    return zettels.filter((z) => !z.tags.some((t) => excluded.has(t)));
  }, [zettels, excludedTags]);

  // --- ordem dos capítulos: vem do corpo das trilhas ---
  const [cited, setCited] = useState<Map<string, Cited>>(() => new Map());
  const idByTitle = useMemo(() => {
    const m = new Map<string, string>();
    for (const z of visible) {
      const k = z.title.trim().toLowerCase();
      if (!m.has(k)) m.set(k, z.id);
    }
    return m;
  }, [visible]);
  const order = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const [id, c] of cited) {
      m.set(id, c.titles.map((t) => idByTitle.get(t)).filter((x): x is string => x !== undefined));
    }
    return m;
  }, [cited, idByTitle]);

  // Assinaturas: o índice, os links e as atribuições são objetos novos a cada gravação.
  const idsKey = useMemo(() => visible.map((z) => `${z.id}:${z.title}`).sort().join('\n'), [visible]);
  const linksKey = useMemo(
    () => links.map((l) => `${l.sourceId}>${l.targetId}${l.type === 'parent-ref' ? '^' : l.type === 'source-ref' ? '@' : ''}`).sort().join(' '),
    [links],
  );
  const ruleRoots = useMemo(() => rules.map((r) => r.zettelId), [rules]);
  const typesKey = useMemo(() => {
    const roots = new Set(ruleRoots);
    const parts: string[] = [];
    for (const [id, a] of assignments) {
      const slug = typeById.get(a.typeId)?.slug;
      if (slug === CLUSTER_SLUG || slug === TRAIL_SLUG || slug === REFERENCE_SLUG || roots.has(id)) parts.push(`${id}:${slug}`);
    }
    return `${ruleRoots.join(' ')}|${parts.sort().join(' ')}`;
  }, [assignments, typeById, ruleRoots]);
  const orderKey = useMemo(() => [...order].map(([id, o]) => `${id}:${o.join(',')}`).sort().join(' '), [order]);

  const atlas = useMemo<Atlas>(
    () =>
      buildAtlas({
        zettels: visible,
        links,
        typeOf: (id) => {
          const a = assignments.get(id);
          return a && typeById.get(a.typeId)?.slug;
        },
        ruleRoots,
        order,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [idsKey, linksKey, typesKey, orderKey],
  );

  // As seções de uma trilha só aparecem depois de lida a trilha: duas passadas.
  useEffect(() => {
    if (!ready) return;
    const meta = new Map(zettels.map((z) => [z.id, z]));
    const want = atlas.ordered.filter((id) => meta.has(id) && cited.get(id)?.version !== versionOf(meta.get(id)!));
    if (want.length === 0) return;
    let off = false;
    void useZettelStore
      .getState()
      .controller?.getBodies(want)
      .then((bodies) => {
        if (off) return;
        setCited((cur) => {
          const next = new Map(cur);
          for (const id of want) {
            const z = meta.get(id)!;
            const titles = parseLinks(bodies.get(id) ?? '')
              .filter((l) => !l.type)
              .map((l) => l.target.trim().toLowerCase());
            next.set(id, { version: versionOf(z), titles, fresh: !isBodyStale(z) });
          }
          return next;
        });
      })
      .catch(() => {});
    return () => {
      off = true;
    };
  }, [ready, atlas, zettels, cited]);

  // --- reconciliação: cidade que nasceu, sumiu ou cresceu ---
  /** Ilhas geradas sem a ordem dos capítulos (corpo não baixado): só em memória. */
  const [drafts, setDrafts] = useState<Map<string, MapIslandData>>(() => new Map());

  useEffect(() => {
    if (!ready) return;
    let off = false;
    const known = new Set(zettels.map((z) => z.id));
    if (lastKnown && [...lastKnown].some((id) => !known.has(id))) deletion = true;
    lastKnown = known;
    const metas = new Map(zettels.map((z) => [z.id, z]));
    const ordered = new Set(atlas.ordered);
    const degree = (id: string) => atlas.degree.get(id) ?? 0;
    /** Situação da ordem dos capítulos desta ilha. */
    const orderOf = (i: AtlasIsland): 'loading' | 'fresh' | 'stale' => {
      if (i.kind !== 'trail') return 'fresh';
      let all: 'fresh' | 'stale' = 'fresh';
      for (const id of [i.root!, ...i.trunk]) {
        if (!ordered.has(id)) continue;
        const c = cited.get(id);
        const z = metas.get(id);
        if (!c || !z || c.version !== versionOf(z)) return 'loading';
        if (!c.fresh) all = 'stale';
      }
      return all;
    };
    const titleOf = (i: AtlasIsland) => (i.root ? (metas.get(i.root)?.title ?? '') : LOOSE_TITLE);

    const work = async () => {
      // Onde cada nota estava gravada no começo da rodada, em qualquer cluster.
      const start = useIslandsStore.getState().islands;
      let homes: Map<string, Origin> | null = null;
      const homeOf = (id: string) => {
        if (!homes) {
          homes = new Map();
          for (const c of atlas.clusters) {
            for (const i of islandsOf(c, (k) => start.get(k))) {
              for (const city of Object.keys(start.get(i.key)?.c ?? {})) homes.set(city, { key: i.key, root: i.root });
            }
          }
        }
        return homes.get(id);
      };
      const arrival = (id: string, key: string): Origin | 'new' | null => {
        const from = originOf(id, key, homeOf(id));
        const recent = Date.now() - (metas.get(id)?.createdAt ?? 0) < NEWBORN_MS;
        return recent && !from?.root ? 'new' : from;
      };

      for (const cluster of atlas.clusters) {
        if (off) return;
        const stored = useIslandsStore.getState().islands;
        const list = islandsOf(cluster, (k) => stored.get(k));
        const mapped = list.some((i) => stored.has(i.key));
        // Cluster nunca aberto: gera só quando a aba dele aparece.
        if (!mapped && !(open && cluster.id === tab)) continue;
        if (!mapped && list.some((i) => orderOf(i) === 'loading')) continue;

        const saves: { id: string; data: MapIslandData }[] = [];
        const changes: IslandChange[] = [];
        const placed: IslandBody[] = [];
        const nextDrafts = new Map<string, MapIslandData>();
        const colorOf = (i: AtlasIsland) => (i.root ? islandColor(i, cluster, rules) : LOOSE_COLOR);
        const note = (i: AtlasIsland, before: City[], r: { cities: City[]; born: string[] }) => {
          if (!mapped || (before.length === 0 && drafts.has(i.key))) return;
          changes.push({
            cluster: cluster.id,
            island: i,
            color: colorOf(i),
            before,
            after: r.cities,
            origins: new Map(r.born.map((id) => [id, arrival(id, i.key)])),
            erased: deletion || before.some((c) => !known.has(c.id)),
          });
        };

        const fresh: AtlasIsland[] = [];
        for (const i of list) {
          const rec = stored.get(i.key);
          if (!rec) {
            fresh.push(i);
            continue;
          }
          let cities = storedCities(rec, i);
          if (orderOf(i) === 'fresh') {
            const r = reconcileIsland(i, degree, rec, (id) => known.has(id));
            if (r.changed) {
              saves.push({ id: i.key, data: toIslandData(r.cities, rec.x, rec.y) });
              note(i, citiesOf(rec), r);
              cities = r.cities;
            }
          }
          if (cities.length) placed.push(islandBody(cities, rec.x, rec.y, labelHalf(titleOf(i))));
        }

        fresh.sort((a, b) => b.trunk.length + b.children.length - a.trunk.length - a.children.length);
        for (const i of fresh) {
          const state = orderOf(i);
          if (state === 'loading') continue;
          const draft = state === 'stale' ? drafts.get(i.key) : undefined;
          if (draft) {
            const cities = storedCities(draft, i);
            if (cities.length) placed.push(islandBody(cities, draft.x, draft.y, labelHalf(titleOf(i))));
            continue;
          }
          await idle();
          if (off) return;
          const { cities, born } = reconcileIsland(i, degree, null);
          const body = islandBody(cities, 0, 0, labelHalf(titleOf(i)));
          const home = findHome(body, placed);
          placed.push({ ...body, ...home });
          const data = toIslandData(cities, home.x, home.y);
          if (state === 'stale') {
            nextDrafts.set(i.key, data);
            continue;
          }
          saves.push({ id: i.key, data });
          note(i, [], { cities, born });
        }
        if (off) return;
        await saveIslands(saves);
        useAtlasStore.getState().addGrowth({
          cluster: cluster.id,
          keys: new Set(list.map((i) => i.key)),
          changes,
          known: (id) => known.has(id),
        });
        if (nextDrafts.size > 0) setDrafts((cur) => new Map([...cur, ...nextDrafts]));
      }
      if (!off) deletion = false;
    };
    queue = queue.then(work).catch((err) => console.error('[mapa]', err));
    return () => {
      off = true;
    };
    // `drafts` só silencia o aviso da ilha que já estava na tela; não refaz a conta.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, atlas, cited, open, tab, remoteVersion]);

  // --- visão para o desenho ---
  const { tabOf, colorOf, placeOf } = useMemo(() => {
    const titles = new Map(visible.map((z) => [z.id, z.title.trim() || 'Sem título']));
    const placeOf = new Map<string, Place>();
    const tabOf = new Map<string, string>();
    const colorOf = new Map<string, string>();
    for (const c of atlas.clusters) {
      const own = rules.find((r) => r.zettelId === c.id)?.color;
      if (c.id !== NO_CLUSTER) {
        tabOf.set(c.id, c.id);
        placeOf.set(c.id, { name: 'Cluster', color: own ?? LOOSE_COLOR });
        if (own) colorOf.set(c.id, own);
      }
      for (const i of c.islands) {
        const color = i.root ? islandColor(i, c, rules) : own;
        for (const id of [i.root, ...i.trunk, ...i.children.map((k) => k.id)]) {
          if (!id) continue;
          tabOf.set(id, c.id);
          if (color) colorOf.set(id, color);
          if (c.id === NO_CLUSTER) continue;
          const named = i.root !== null && i.root !== id;
          placeOf.set(id, { name: named ? titles.get(i.root!)! : c.title, color: color ?? LOOSE_COLOR });
        }
      }
    }
    // Referência não tem lugar no mapa: a busca mostra o que ela é.
    for (const z of visible) {
      const a = assignments.get(z.id);
      if (a && typeById.get(a.typeId)?.slug === REFERENCE_SLUG) placeOf.set(z.id, { name: 'Referência', color: LOOSE_COLOR });
    }
    return { tabOf, colorOf, placeOf };
    // Os títulos entram pela assinatura do atlas.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [atlas, rules]);

  const clusters = useMemo<ClusterView[]>(() => {
    const titles = new Map(visible.map((z) => [z.id, z.title.trim() || 'Sem título']));
    return atlas.clusters.map((c) => ({
      id: c.id,
      title: c.title,
      color: rules.find((r) => r.zettelId === c.id)?.color ?? null,
      total: c.islands.reduce((n, i) => n + i.trunk.length + i.children.length, 0),
      omitted: c.omitted,
      islands: islandsOf(c, (k) => islands.get(k)).flatMap((i): IslandView[] => {
        const data = islands.get(i.key) ?? drafts.get(i.key);
        const cities = data ? storedCities(data, i) : [];
        if (!data || cities.length === 0) return [];
        const title = i.root ? titles.get(i.root)! : LOOSE_TITLE;
        return [
          {
            key: i.key,
            kind: i.kind,
            root: i.root,
            title: title.length > LABEL_CHARS ? `${title.slice(0, LABEL_CHARS - 1)}…` : title,
            color: i.root ? islandColor(i, c, rules) : LOOSE_COLOR,
            trunk: i.trunk,
            children: i.children,
            cities,
            x: data.x,
            y: data.y,
            half: labelHalf(title),
          },
        ];
      }),
    }));
    // Os títulos entram pela assinatura do atlas.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [atlas, islands, drafts, rules]);

  return useMemo(() => ({ clusters, tabOf, colorOf, placeOf, ready }), [clusters, tabOf, colorOf, placeOf, ready]);
}

/** Cor da regra da raiz; senão uma da paleta, pela ordem de criação no cluster. */
function islandColor(island: AtlasIsland, cluster: AtlasCluster, rules: { zettelId: string; color: string }[]): string {
  const rule = rules.find((r) => r.zettelId === island.root);
  if (rule) return rule.color;
  const roots = cluster.islands.map((i) => i.root).filter((r): r is string => r !== null).sort();
  return ISLAND_COLORS[roots.indexOf(island.root!) % ISLAND_COLORS.length];
}
