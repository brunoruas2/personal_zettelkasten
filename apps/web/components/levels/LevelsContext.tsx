'use client';

import { createContext, useCallback, useContext, useMemo, useSyncExternalStore, type ReactNode } from 'react';
import { seedBodyWithParent, type LinkType } from '@zettelkasten/core';
import { useZettelStore } from '../../store/useZettelStore';
import { ensureReferenceType } from '../../lib/references';
import { assign } from '../../lib/typeSync';
import { useMapData, type MapData } from './useMapData';

/** Cor padrão de janela de zettel sem ilha (ciano do tema). */
export const DEFAULT_ACCENT = '#19f2ff';
/** Janela em edição. */
export const EDIT_ACCENT = '#ffb000';

/**
 * O que as telas dos níveis compartilham: dados do mapa (ilhas e cores
 * delas), cor por zettel, resolução de `[[título]]` e se o aparelho é
 * celular. Montado uma vez em `Levels`.
 */
export interface LevelsEnv {
  data: MapData;
  /** Cor da ilha do zettel no mapa (ou o ciano do tema). */
  accentOf: (id: string) => string;
  /** `[[título]]` → id, sem caixa (mesma regra do `findByTitle`). */
  resolveTitle: (title: string) => string | undefined;
  isMobile: boolean;
  /** Celular em paisagem curta (`isMobile` + `orientation: landscape` + `max-height: 500px`). */
  isLandscape: boolean;
  /** `[[novo]]` no editor: cria o zettel citado. `[[@novo]]` nasce Referência e sem pai. */
  createLinked: (title: string, parentTitle?: string, type?: LinkType) => Promise<void>;
}

const Ctx = createContext<LevelsEnv | null>(null);

export function useLevelsEnv(): LevelsEnv {
  const v = useContext(Ctx);
  if (!v) throw new Error('useLevelsEnv fora de <LevelsEnvProvider>');
  return v;
}

const MOBILE_QUERY = '(pointer: coarse), (max-width: 1023px)';

function subscribeMobile(cb: () => void): () => void {
  const mq = window.matchMedia(MOBILE_QUERY);
  mq.addEventListener('change', cb);
  return () => mq.removeEventListener('change', cb);
}

/** Celular = toque ou viewport estreito (mesma regra de `isMobileDevice` da galáxia). */
export function useIsMobile(): boolean {
  return useSyncExternalStore(
    subscribeMobile,
    () => window.matchMedia(MOBILE_QUERY).matches,
    () => false,
  );
}

const LANDSCAPE_QUERY = '(orientation: landscape) and (max-height: 500px)';

function subscribeLandscape(cb: () => void): () => void {
  const mq = window.matchMedia(LANDSCAPE_QUERY);
  mq.addEventListener('change', cb);
  return () => mq.removeEventListener('change', cb);
}

/** Celular em paisagem com pouca altura: topbar compacta, trilho lateral de níveis. */
export function useLandscapeShort(): boolean {
  const mobile = useIsMobile();
  const landscape = useSyncExternalStore(
    subscribeLandscape,
    () => window.matchMedia(LANDSCAPE_QUERY).matches,
    () => false,
  );
  return mobile && landscape;
}

export function LevelsEnvProvider({ children }: { children: ReactNode }) {
  const data = useMapData();
  const isMobile = useIsMobile();
  const isLandscape = useLandscapeShort();
  const createZettel = useZettelStore((s) => s.createZettel);
  const zettels = useZettelStore((s) => s.zettels);

  const idByTitle = useMemo(() => {
    const m = new Map<string, string>();
    for (const z of zettels) {
      const k = z.title.trim().toLowerCase();
      if (!m.has(k)) m.set(k, z.id);
    }
    return m;
  }, [zettels]);

  const { colorOf } = data;
  const accentOf = useCallback((id: string) => colorOf.get(id) ?? DEFAULT_ACCENT, [colorOf]);

  const resolveTitle = useCallback((title: string) => idByTitle.get(title.trim().toLowerCase()), [idByTitle]);

  const createLinked = useCallback(
    async (title: string, parentTitle?: string, type?: LinkType) => {
      if (type === 'source-ref') {
        const z = await createZettel({ title, body: '', tags: [] });
        try {
          const res = await assign(z.id, await ensureReferenceType());
          if (!res.ok) throw new Error(res.error);
        } catch (err) {
          // O zettel e o link valem; só faltou o tipo, que dá para atribuir à mão.
          console.error('[referência]', err);
        }
        return;
      }
      await createZettel({ title, body: seedBodyWithParent(parentTitle), tags: [] });
    },
    [createZettel],
  );

  const value = useMemo<LevelsEnv>(
    () => ({ data, accentOf, resolveTitle, isMobile, isLandscape, createLinked }),
    [data, accentOf, resolveTitle, isMobile, isLandscape, createLinked],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
