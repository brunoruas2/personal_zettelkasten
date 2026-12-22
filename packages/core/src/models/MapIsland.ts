/**
 * Ilha do Mapa: posição das cidades (zettels) de uma ilha, gravada inteira. O
 * desenho depende da ordem em que as notas nasceram, então não dá para
 * recalcular; e empurrar vizinhas muda várias posições de uma vez, por isso a
 * unidade de gravação (e do last-write-wins) é a ilha, não a cidade.
 */
export interface MapIslandData {
  v: 1;
  /** Posição-base da ilha no mapa do cluster. */
  x: number;
  y: number;
  /** zettelId → [x, y, conexões], relativo à ilha. */
  c: Record<string, [number, number, number]>;
}

export type MapIslandSyncState = 'pending' | 'synced' | 'rejected';

export interface MapIslandRecord {
  /** `i:<zettel que dá nome à ilha>` ou `l:<cluster|none>:<n>`. */
  id: string;
  data: MapIslandData;
  /** Relógio do cliente: decide o LWW. */
  updatedAt: number;
  syncState: MapIslandSyncState;
}

/** `updatedAt` da ilha gerada do zero: sempre perde para a que já tem história. */
export const ISLAND_SEED_AT = 1;

export interface ServerMapIsland {
  id: string;
  data: MapIslandData;
  updated_at: number;
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Valida o que veio de fora (servidor, backup). `null` = descarta. */
export function parseIslandData(raw: unknown): MapIslandData | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Partial<MapIslandData>;
  if (r.v !== 1 || !finite(r.x) || !finite(r.y) || typeof r.c !== 'object' || r.c === null) return null;
  const c: MapIslandData['c'] = {};
  for (const [id, p] of Object.entries(r.c)) {
    if (Array.isArray(p) && p.length === 3 && p.every(finite)) c[id] = [p[0], p[1], p[2]];
  }
  return { v: 1, x: r.x, y: r.y, c };
}

export function islandToServer(r: MapIslandRecord): ServerMapIsland {
  return { id: r.id, data: r.data, updated_at: r.updatedAt };
}

export function serverToIsland(s: ServerMapIsland): MapIslandRecord | null {
  const data = parseIslandData(s.data);
  return data ? { id: s.id, data, updatedAt: s.updated_at, syncState: 'synced' } : null;
}
