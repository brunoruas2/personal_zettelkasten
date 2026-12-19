'use client';

import { useMemo } from 'react';
import { radialLayout, type Link, type RadialNode, type ZettelMeta } from '@zettelkasten/core';
import { useZettelStore } from '../../store/useZettelStore';
import type { NodeColorRule } from '../../lib/graphColors';

/** Caixa envolvente em coordenadas de mundo. */
export interface BBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/**
 * Dados do Mapa em arrays planos (índice = posição no array), só dos zettels
 * visíveis. O layout (`radialLayout`) só é refeito quando ids, links ou regras
 * mudam — nunca por edição de texto nem por frame.
 */
export interface MapData {
  count: number;
  ids: string[];
  metas: ZettelMeta[];
  indexById: Map<string, number>;
  xs: Float64Array;
  ys: Float64Array;
  degree: Int32Array;
  /** Descendentes na árvore radial (sem o próprio zettel); dá o tamanho da bolinha. */
  descendants: Int32Array;
  /** Cor do cluster, ou null. */
  nebula: (string | null)[];
  adjacency: number[][];
  /** Filhos (direcionado: quem cita → citado), só links comuns; `[[^pai]]` fica de fora. */
  children: number[][];
  /** Pai na árvore radial, ou -1. */
  parent: Int32Array;
  /** Índices em ordem de importância (raízes, depois os mais ligados). */
  labelOrder: number[];
  bbox: BBox | null;
  /** Índice já carregado ao menos uma vez. */
  ready: boolean;
}

function build(
  visible: ZettelMeta[],
  layout: Map<string, RadialNode>,
  links: Link[],
  rules: NodeColorRule[],
): Omit<MapData, 'ready'> {
  const metas = visible.filter((z) => layout.has(z.id));
  const count = metas.length;
  const ids = metas.map((z) => z.id);
  const indexById = new Map(ids.map((id, i) => [id, i]));
  const xs = new Float64Array(count);
  const ys = new Float64Array(count);
  const parent = new Int32Array(count).fill(-1);
  const nebula: (string | null)[] = new Array(count);
  const isRoot = new Uint8Array(count);
  const colorOfRoot = new Map(rules.map((r) => [r.zettelId, r.color]));
  let bbox: BBox | null = null;
  for (let i = 0; i < count; i++) {
    const node = layout.get(ids[i])!;
    xs[i] = node.x;
    ys[i] = node.y;
    parent[i] = node.parent === null ? -1 : (indexById.get(node.parent) ?? -1);
    nebula[i] = node.root === null ? null : (colorOfRoot.get(node.root) ?? null);
    if (colorOfRoot.has(ids[i])) isRoot[i] = 1;
    if (!bbox) bbox = { minX: node.x, minY: node.y, maxX: node.x, maxY: node.y };
    else {
      bbox.minX = Math.min(bbox.minX, node.x);
      bbox.minY = Math.min(bbox.minY, node.y);
      bbox.maxX = Math.max(bbox.maxX, node.x);
      bbox.maxY = Math.max(bbox.maxY, node.y);
    }
  }

  const adjSets: Set<number>[] = Array.from({ length: count }, () => new Set<number>());
  const childSets: Set<number>[] = Array.from({ length: count }, () => new Set<number>());
  for (const l of links) {
    const a = indexById.get(l.sourceId);
    const b = indexById.get(l.targetId);
    if (a === undefined || b === undefined || a === b) continue;
    if (l.type !== 'parent-ref') childSets[a].add(b);
    adjSets[a].add(b);
    adjSets[b].add(a);
  }
  const adjacency = adjSets.map((s) => [...s]);
  const children = childSets.map((s) => [...s]);
  const degree = Int32Array.from(adjacency, (a) => a.length);

  // Descendentes: folhas sobem a contagem para o pai (sem recursão).
  const descendants = new Int32Array(count);
  const pending = new Int32Array(count);
  for (let i = 0; i < count; i++) if (parent[i] >= 0) pending[parent[i]]++;
  const ready: number[] = [];
  for (let i = 0; i < count; i++) if (pending[i] === 0) ready.push(i);
  for (let q = 0; q < ready.length; q++) {
    const i = ready[q];
    const p = parent[i];
    if (p < 0) continue;
    descendants[p] += descendants[i] + 1;
    if (--pending[p] === 0) ready.push(p);
  }

  const labelOrder = Array.from({ length: count }, (_, i) => i).sort(
    (a, b) => isRoot[b] - isRoot[a] || degree[b] - degree[a] || (ids[a] < ids[b] ? -1 : 1),
  );

  return { count, ids, metas, indexById, xs, ys, degree, descendants, nebula, adjacency, children, parent, labelOrder, bbox };
}

export function useMapData(): MapData {
  const zettels = useZettelStore((s) => s.zettels);
  const links = useZettelStore((s) => s.links);
  const excludedTags = useZettelStore((s) => s.graphExcludedTags);
  const rules = useZettelStore((s) => s.graphNodeColors);
  const isLoading = useZettelStore((s) => s.isLoading);

  const visible = useMemo(() => {
    if (!excludedTags.length) return zettels;
    const excluded = new Set(excludedTags);
    return zettels.filter((z) => !z.tags.some((t) => excluded.has(t)));
  }, [zettels, excludedTags]);

  // Assinaturas: o índice e os links são arrays novos a cada gravação.
  const idsKey = useMemo(() => visible.map((z) => z.id).sort().join(' '), [visible]);
  const linksKey = useMemo(
    () => links.map((l) => `${l.sourceId}>${l.targetId}${l.type ? '^' : ''}`).sort().join(' '),
    [links],
  );
  const rootsKey = rules.map((r) => r.zettelId).join(' ');
  const layout = useMemo(
    () => radialLayout({ ids: visible.map((z) => z.id), links, roots: rules.map((r) => r.zettelId) }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [idsKey, linksKey, rootsKey],
  );

  return useMemo(
    () => ({ ...build(visible, layout, links, rules), ready: !isLoading }),
    [visible, layout, links, rules, isLoading],
  );
}
