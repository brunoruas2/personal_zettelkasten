import { IslandStore } from '@zettelkasten/db-web'
import {
  ISLAND_SEED_AT,
  islandToServer,
  serverToIsland,
  type MapIslandData,
  type MapIslandRecord,
  type ServerMapIsland,
} from '@zettelkasten/core'
import { api, AuthError } from './api'

/**
 * Ilhas do Mapa: posição das cidades. Uma linha por ilha, last-write-wins por
 * `updatedAt`. A ilha gerada do zero nasce com `ISLAND_SEED_AT`, então perde
 * para qualquer versão que já tenha crescido em outro aparelho.
 */
const islandStore = new IslandStore()

const SINCE_KEY = 'zettel_islands_since'
const PUSH_BATCH = 50
const PUSH_DELAY_MS = 2_000

/** Chaves de `localStorage` das ilhas — o logout as remove. */
export const ISLAND_STORAGE_KEYS = [SINCE_KEY]

type Listener = (records: MapIslandRecord[], remote: boolean) => void
const listeners = new Set<Listener>()

/** `remote` = veio do servidor (o mapa precisa conferir se falta alguma cidade). */
export function subscribeIslands(listener: Listener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function emit(records: MapIslandRecord[], remote: boolean): void {
  if (records.length > 0) listeners.forEach((l) => l(records, remote))
}

export function loadIslands(): Promise<MapIslandRecord[]> {
  return islandStore.getAll()
}

function readSince(): number {
  try {
    return Number(localStorage.getItem(SINCE_KEY)) || 0
  } catch {
    return 0
  }
}

/** Grava o que veio do servidor, sem passar por cima de edição local mais nova. */
async function adopt(incoming: ServerMapIsland[]): Promise<void> {
  if (incoming.length === 0) return
  const local = new Map((await islandStore.getAll()).map((r) => [r.id, r]))
  const next: MapIslandRecord[] = []
  for (const s of incoming) {
    const cur = local.get(s.id)
    if (cur && cur.updatedAt > s.updated_at) continue
    if (cur && cur.updatedAt === s.updated_at && cur.syncState === 'synced') continue
    const rec = serverToIsland(s)
    if (rec) next.push(rec)
  }
  await islandStore.putMany(next)
  emit(next, true)
}

/** Pull delta. `false` = sem conversa com o servidor (offline ou servidor antigo). */
export async function pullIslands(): Promise<boolean> {
  try {
    let since = readSince()
    // IndexedDB apagado com o cursor vivo no localStorage: recomeça.
    if (since > 0 && (await islandStore.count()) === 0) since = 0
    const res = await api.get(`/api/map-islands?since=${since}`)
    if (!res.ok) return false
    const data: { islands: ServerMapIsland[]; server_time: number } = await res.json()
    await adopt(data.islands)
    try {
      localStorage.setItem(SINCE_KEY, String(data.server_time))
    } catch {
      // sem localStorage o próximo pull só traz mais do que precisa
    }
    return true
  } catch (err) {
    if (err instanceof AuthError) throw err
    return false
  }
}

let pushing: Promise<void> | null = null

export function pushPendingIslands(): Promise<void> {
  pushing ??= doPush().finally(() => {
    pushing = null
  })
  return pushing
}

async function doPush(): Promise<void> {
  try {
    const pending = await islandStore.listPending()
    for (let i = 0; i < pending.length; i += PUSH_BATCH) {
      const chunk = pending.slice(i, i + PUSH_BATCH)
      const res = await api.put('/api/map-islands', { islands: chunk.map(islandToServer) })
      if (res.ok) {
        const { ignored }: { ignored: ServerMapIsland[] } = await res.json()
        for (const r of chunk) await islandStore.markState(r.id, r.updatedAt, 'synced')
        // Perdeu o last-write-wins: fica com o desenho do servidor, mesmo no empate.
        const same = new Map(chunk.map((r) => [r.id, r]))
        const lost = ignored.filter((s) => JSON.stringify(same.get(s.id)?.data) !== JSON.stringify(s.data))
        const records = lost.map(serverToIsland).filter((r): r is MapIslandRecord => r !== null)
        const current = new Map((await islandStore.getAll()).map((r) => [r.id, r]))
        const adopted = records.filter((r) => (current.get(r.id)?.updatedAt ?? 0) <= r.updatedAt)
        await islandStore.putMany(adopted)
        emit(adopted, true)
      } else if (res.status === 404 || res.status === 405 || res.status >= 500) {
        return // servidor antigo ou fora do ar: a próxima rodada tenta de novo
      } else {
        for (const r of chunk) await islandStore.markState(r.id, r.updatedAt, 'rejected')
      }
    }
  } catch (err) {
    if (err instanceof AuthError) throw err
    // rede — fica pendente
  }
}

let timer: ReturnType<typeof setTimeout> | undefined

/** Grava ilhas mudadas neste aparelho. `prev` ausente = gerada do zero. */
export async function saveIslands(entries: { id: string; data: MapIslandData }[]): Promise<void> {
  if (entries.length === 0) return
  const local = new Map((await islandStore.getAll()).map((r) => [r.id, r]))
  const now = Date.now()
  const records = entries.map(({ id, data }): MapIslandRecord => {
    const prev = local.get(id)
    return {
      id,
      data,
      updatedAt: prev ? Math.max(now, prev.updatedAt + 1) : ISLAND_SEED_AT,
      syncState: 'pending',
    }
  })
  await islandStore.putMany(records)
  emit(records, false)
  clearTimeout(timer)
  timer = setTimeout(() => void pushPendingIslands().catch(() => {}), PUSH_DELAY_MS)
}
