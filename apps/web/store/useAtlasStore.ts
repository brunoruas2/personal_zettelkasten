import { create } from 'zustand'
import type { AtlasIsland, City } from '@zettelkasten/core'

/** Crescimento de uma ilha: alimenta o aviso com antes e depois. */
export interface Growth {
  cluster: string
  island: AtlasIsland
  color: string
  before: City[]
  after: City[]
  /** Cidades que nasceram e cidades que ganharam conexão. */
  born: string[]
  grew: string[]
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
  addGrowth: (list: Growth[]) => void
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
  addGrowth: (list) => {
    if (list.length === 0) return
    // Mudanças seguidas na mesma ilha viram um aviso: o primeiro "antes" e o último "depois".
    const next = new Map(get().growth.map((g) => [g.island.key, g]))
    for (const g of list) {
      const prev = next.get(g.island.key)
      const born = [...new Set([...(prev?.born ?? []), ...g.born])]
      const grew = [...new Set([...(prev?.grew ?? []), ...g.grew])].filter((id) => !born.includes(id))
      next.set(g.island.key, { ...g, before: prev?.before ?? g.before, born, grew })
    }
    set({ growth: [...next.values()] })
  },
  dismissGrowth: (key) => set({ growth: get().growth.filter((g) => g.island.key !== key) }),
}))
