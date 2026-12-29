'use client';

import { useEffect, useState } from 'react';
import { getCachedBody, setCachedBody, subscribeBody } from '../lib/bodyCache';
import { isBodyMissing, loadZettel } from '../lib/bodySync';

export type BodyStatus = 'loading' | 'ready' | 'stale' | 'missing';

/**
 * Corpo de um zettel para exibição: cache LRU, senão IndexedDB (buscando no
 * servidor se estiver desatualizado e houver rede). `stale` = há um corpo, mas
 * de uma versão anterior; `missing` = nada baixado neste aparelho. `bodyId` = de quem
 * é o corpo: logo após trocar de `id`, um render ainda traz o do zettel anterior.
 */
export function useZettelBody(id: string | null): { body: string; status: BodyStatus; bodyId: string | null } {
  const [state, setState] = useState<{ body: string; status: BodyStatus; bodyId: string | null }>(() => {
    const cached = id ? getCachedBody(id) : undefined;
    return cached !== undefined ? { body: cached, status: 'ready', bodyId: id } : { body: '', status: 'loading', bodyId: id };
  });
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (!id) return;
    return subscribeBody(id, () => setVersion((v) => v + 1));
  }, [id]);

  useEffect(() => {
    if (!id) return;
    const cached = getCachedBody(id);
    if (cached !== undefined) {
      setState({ body: cached, status: 'ready', bodyId: id });
      return;
    }
    let cancelled = false;
    setState((s) => (s.status === 'loading' ? s : { body: s.body, status: 'loading', bodyId: s.bodyId }));
    void loadZettel(id).then(({ zettel, stale }) => {
      if (cancelled) return;
      if (!zettel || isBodyMissing(zettel)) {
        setState({ body: '', status: 'missing', bodyId: id });
      } else if (stale) {
        setState({ body: zettel.body, status: 'stale', bodyId: id });
      } else {
        setCachedBody(id, zettel.body, zettel.bodyLen);
        setState({ body: zettel.body, status: 'ready', bodyId: id });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [id, version]);

  return state;
}
