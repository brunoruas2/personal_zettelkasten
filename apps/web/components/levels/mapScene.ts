import {
  cityRadius,
  driftIslands,
  gatherIslands,
  islandBody,
  islandGeometry,
  islandRoads,
  labelAnchor,
  type City,
  type IslandGeometry,
  type Link,
} from '@zettelkasten/core';
import type { ClusterView, IslandView } from './useMapData';

export interface View {
  cx: number;
  cy: number;
  scale: number;
}

export interface Box {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

const MIN_SCALE = 0.03;
const MAX_SCALE = 4;

export function clampScale(s: number): number {
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, s));
}

/** Câmera que enquadra `box` com margem em px, sem passar da escala `cap`. */
export function fitView(box: Box | null, w: number, h: number, margin = 40, cap = 1.25): View {
  if (!box || w <= 0 || h <= 0) return { cx: 0, cy: 0, scale: 0.5 };
  const bw = Math.max(1, box.maxX - box.minX);
  const bh = Math.max(1, box.maxY - box.minY);
  const scale = clampScale(Math.min(cap, (w - margin * 2) / bw, (h - margin * 2) / bh));
  return { cx: (box.minX + box.maxX) / 2, cy: (box.minY + box.maxY) / 2, scale };
}

export interface IslandPaths {
  land: Path2D;
  shallow: Path2D;
  deep: Path2D;
  cells: Path2D[];
  roads: Path2D;
}

export interface SceneIsland {
  view: IslandView;
  /** Posição na tela do mapa, já com a deriva. */
  x: number;
  y: number;
  geo: IslandGeometry;
  paths: IslandPaths;
  /** Centro e base do nome, no mundo. */
  label: { x: number; y: number };
  /** Índice da primeira cidade nos arrays da cena. */
  first: number;
}

/** Aba ativa em arrays planos (índice = cidade). */
export interface Scene {
  islands: SceneIsland[];
  ids: string[];
  indexById: Map<string, number>;
  xs: Float64Array;
  ys: Float64Array;
  rs: Float64Array;
  /** Ilha de cada cidade. */
  isle: Int32Array;
  /** Cidade-pai na ilha, ou -1. */
  parent: Int32Array;
  near: number[][];
  /** Quem cita → citado, só links comuns (`[[^pai]]` e `[[@fonte]]` ficam de fora). */
  children: number[][];
  bbox: Box | null;
}

const shapes = new WeakMap<City[], { geo: IslandGeometry; paths: IslandPaths; of: string }>();

/** Contornos de uma ilha; guardados enquanto as cidades e as linhas não mudam. */
function shapeOf(v: IslandView): { geo: IslandGeometry; paths: IslandPaths } {
  const of = islandRoads(v, v.cities);
  const hit = shapes.get(v.cities);
  if (hit && hit.of === of) return hit;
  const geo = hit?.geo ?? islandGeometry(v.key, v.cities);
  const paths: IslandPaths = {
    land: new Path2D(geo.land),
    shallow: new Path2D(geo.shallow),
    deep: new Path2D(geo.deep),
    cells: geo.cells.map((c) => new Path2D(c)),
    roads: new Path2D(of),
  };
  const made = { geo, paths, of };
  shapes.set(v.cities, made);
  return made;
}

export function buildScene(cluster: ClusterView | undefined, links: Link[]): Scene {
  const views = cluster?.islands ?? [];
  const bodies = views.map((v) => islandBody(v.cities, v.x, v.y, v.half));
  driftIslands(bodies);
  gatherIslands(bodies);

  const ids: string[] = [];
  const isle: number[] = [];
  const xs: number[] = [];
  const ys: number[] = [];
  const rs: number[] = [];
  let bbox: Box | null = null;
  const islands = views.map((view, k): SceneIsland => {
    const { x, y } = bodies[k];
    const first = ids.length;
    for (const c of view.cities) {
      ids.push(c.id);
      isle.push(k);
      xs.push(x + c.x);
      ys.push(y + c.y);
      rs.push(cityRadius(c.deg));
    }
    const { geo, paths } = shapeOf(view);
    const l = labelAnchor(view.cities);
    const label = { x: x + l.x, y: y + l.y };
    const b: Box = {
      minX: Math.min(x + geo.x + 45, label.x - view.half),
      minY: Math.min(y + geo.y + 45, label.y - 34),
      maxX: Math.max(x + geo.x + geo.w - 45, label.x + view.half),
      maxY: y + geo.y + geo.h - 45,
    };
    bbox = bbox
      ? {
          minX: Math.min(bbox.minX, b.minX),
          minY: Math.min(bbox.minY, b.minY),
          maxX: Math.max(bbox.maxX, b.maxX),
          maxY: Math.max(bbox.maxY, b.maxY),
        }
      : b;
    return { view, x, y, geo, paths, label, first };
  });

  const indexById = new Map(ids.map((id, i) => [id, i]));
  const parent = new Int32Array(ids.length).fill(-1);
  for (const v of views) {
    for (const c of v.children) {
      const i = indexById.get(c.id);
      if (i !== undefined) parent[i] = indexById.get(c.parent) ?? -1;
    }
  }
  const near = ids.map(() => new Set<number>());
  const children = ids.map(() => new Set<number>());
  for (const l of links) {
    const a = indexById.get(l.sourceId);
    const b = indexById.get(l.targetId);
    if (a === undefined || b === undefined || a === b || l.type === 'source-ref') continue;
    if (l.type !== 'parent-ref') children[a].add(b);
    near[a].add(b);
    near[b].add(a);
  }
  return {
    islands,
    ids,
    indexById,
    xs: Float64Array.from(xs),
    ys: Float64Array.from(ys),
    rs: Float64Array.from(rs),
    isle: Int32Array.from(isle),
    parent,
    near: near.map((s) => [...s]),
    children: children.map((s) => [...s]),
    bbox,
  };
}

/** Carros por ilha. */
const MAX_CARS = 5;

/** Trajetos do tráfego: ligações entre notas já estudadas e pares de ilhas vizinhas. */
export interface Traffic {
  runs: { pts: [number, number][]; len: number }[];
  ships: { x: number; y: number; rx: number; ry: number; a: number }[];
}

export function buildTraffic(scene: Scene, studied: (city: number) => boolean): Traffic {
  const runs: Traffic['runs'] = [];
  for (const { view } of scene.islands) {
    const open = view.children.flatMap((c): [number, number][] => {
      const a = scene.indexById.get(c.parent);
      const b = scene.indexById.get(c.id);
      return a !== undefined && b !== undefined && studied(a) && studied(b) ? [[a, b]] : [];
    });
    const cars = Math.min(MAX_CARS, open.length);
    for (let k = 0; k < cars; k++) {
      const [a, b] = open[Math.floor((k * open.length) / cars)];
      runs.push({
        pts: [
          [scene.xs[a], scene.ys[a]],
          [scene.xs[b], scene.ys[b]],
        ],
        len: Math.hypot(scene.xs[b] - scene.xs[a], scene.ys[b] - scene.ys[a]),
      });
    }
  }
  const mids = scene.islands.map((i) => [i.x + i.geo.x + i.geo.w / 2, i.y + i.geo.y + i.geo.h / 2]);
  const ships: Traffic['ships'] = [];
  for (let k = 0; k + 1 < mids.length && k < 6; k++) {
    const [ax, ay] = mids[k];
    const [bx, by] = mids[k + 1];
    const d = Math.hypot(bx - ax, by - ay);
    ships.push({ x: (ax + bx) / 2, y: (ay + by) / 2, rx: d / 2, ry: Math.max(60, d * 0.28), a: Math.atan2(by - ay, bx - ax) });
  }
  return { runs, ships };
}
