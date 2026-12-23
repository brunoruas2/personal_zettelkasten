import { create } from 'zustand'
import { islandDiff, withoutDeleted, type AtlasIsland, type City, type IslandDiff } from '@zettelkasten/core'

/** Ilha de onde uma nota veio. `root` nulo = ilha de notas soltas. */
export interface Origin {
  key: string
  root: string | null
}

/** Mudança gravada numa ilha. */
export interface IslandChange {
  cluster: string
  island: AtlasIsland
  color: string
  before: City[]
  after: City[]
  /** Origem de quem entrou: `new` = nota recém-criada; `null` = desconhecida. */
  origins: Map<string, Origin | 'new' | null>
  /** Houve nota apagada nesta rodada: o que ela levou não vira aviso. */
  erased: boolean
}

/** Aviso pendente: o primeiro "antes", o último "depois" e o saldo entre eles. */
export type Growth = IslandChange & IslandDiff

/** Rodada de um cluster: o que mudou e as ilhas que ele ainda tem. */
export interface AtlasRound {
  cluster: string
  keys: Set<string>
  changes: IslandChange[]
  known: (id: string) => boolean
}

/** Última ilha de onde cada nota saiu nesta sessão. */
const departed = new Map<string, Origin>()

/**
 * De onde veio a nota que apareceu na ilha `key`. Trocar o pai no editor pode
 * virar duas gravações, com parada numa ilha solta: a ilha com nome ganha dela.
 */
export function originOf(id: string, key: string, stored: Origin | undefined): Origin | null {
  const pending = useAtlasStore.getState().growth.find((g) => g.island.key !== key && g.left.includes(id))
  if (pending) return { key: pending.island.key, root: pending.island.root }
  if (stored?.root) return stored
  const last = departed.get(id)
  return last && last.key !== key ? last : (stored ?? null)
}

const TRAFFIC_KEY = 'zettel_map_traffic'

function savedTraffic(): boolean {
  try {
    return localStorage.getItem(TRAFFIC_KEY) !== 'off'
  } catch {
    return true
  }
}

interface AtlasState {
  /** Aba (cluster) aberta. */
  tab: string | null
  /** Pedido de câmera: centraliza este zettel nesta escala. */
  target: { id: string; scale: number; seq: number } | null
  /** Hub note acesa. */
  hub: string | null
  panel: boolean
  traffic: boolean
  growth: Growth[]
  setTab: (tab: string) => void
  aim: (id: string, scale: number) => void
  clearTarget: () => void
  setHub: (id: string | null) => void
  setPanel: (open: boolean) => void
  toggleTraffic: () => void
  addGrowth: (round: AtlasRound) => void
  dismissGrowth: (key: string) => void
}

let seq = 0

export const useAtlasStore = create<AtlasState>((set, get) => ({
  tab: null,
  target: null,
  hub: null,
  panel: false,
  traffic: savedTraffic(),
  growth: [],
  setTab: (tab) => {
    if (tab !== get().tab) set({ tab, hub: null })
  },
  aim: (id, scale) => set({ target: { id, scale, seq: ++seq } }),
  clearTarget: () => set({ target: null }),
  setHub: (hub) => set({ hub }),
  setPanel: (panel) => set({ panel }),
  toggleTraffic: () => {
    const traffic = !get().traffic
    try {
      localStorage.setItem(TRAFFIC_KEY, traffic ? 'on' : 'off')
    } catch {
      // vale só para esta sessão
    }
    set({ traffic })
  },
  addGrowth: ({ cluster, keys, changes, known }) => {
    const cur = get().growth
    // Ilha que deixou de existir leva o aviso dela.
    const kept = cur.filter((g) => g.cluster !== cluster || keys.has(g.island.key))
    if (changes.length === 0 && kept.length === cur.length) return
    const next = new Map(kept.map((g) => [g.island.key, g]))
    for (const c of changes) {
      const { key, root } = c.island
      for (const id of islandDiff(c.before, c.after)?.left ?? []) departed.set(id, { key, root })
      const prev = next.get(key)
      const first = prev?.before ?? c.before
      const before = c.erased ? withoutDeleted(first, c.after, known) : first
      const diff = islandDiff(before, c.after)
      if (diff) next.set(key, { ...c, ...diff, before, origins: new Map([...c.origins, ...(prev?.origins ?? [])]) })
      else next.delete(key)
    }
    set({ growth: [...next.values()] })
  },
  dismissGrowth: (key) => set({ growth: get().growth.filter((g) => g.island.key !== key) }),
}))
