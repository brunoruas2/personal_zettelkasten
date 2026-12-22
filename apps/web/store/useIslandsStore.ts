import { create } from 'zustand'
import type { MapIslandData } from '@zettelkasten/core'
import { loadIslands, subscribeIslands } from '../lib/islandSync'

interface IslandsState {
  /** Já leu o IndexedDB. */
  ready: boolean
  islands: Map<string, MapIslandData>
  /** Avança quando chegam ilhas do servidor: o mapa confere de novo o que falta. */
  remoteVersion: number
}

export const useIslandsStore = create<IslandsState>(() => ({
  ready: false,
  islands: new Map(),
  remoteVersion: 0,
}))

/** Lê o IndexedDB e acompanha gravações locais e de sync. Devolve o cancelamento. */
export function initIslandsStore(): () => void {
  void loadIslands()
    .catch(() => [])
    .then((all) =>
      useIslandsStore.setState((s) => ({
        ready: true,
        // O que chegou durante a leitura é mais novo.
        islands: new Map([...all.map((r) => [r.id, r.data] as const), ...s.islands]),
      })),
    )
  return subscribeIslands((records, remote) =>
    useIslandsStore.setState((s) => {
      const islands = new Map(s.islands)
      for (const r of records) islands.set(r.id, r.data)
      return { islands, remoteVersion: remote ? s.remoteVersion + 1 : s.remoteVersion }
    }),
  )
}
