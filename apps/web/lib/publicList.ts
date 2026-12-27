'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { applyItemOps, type ItemOp } from '@zettelkasten/core';

// Zettel público no aparelho do visitante: último retrato + fila de ações, em
// localStorage. A tela é o retrato com a fila aplicada por cima. `fetch` direto,
// sem lib/api (um 401 mandaria para o login).

export const PUBLIC_CACHE = 'zettelkasten-public-v1';
const POLL_MS = 5000;
const BATCH = 50;

interface Saved {
  snapshot: { title: string; body: string } | null;
  queue: ItemOp[];
}

export type PublicStatus = 'loading' | 'online' | 'offline' | 'gone';

const keyOf = (token: string) => `zettel_public_${token}`;

function load(token: string): Saved {
  try {
    const saved = JSON.parse(localStorage.getItem(keyOf(token)) ?? '') as Saved;
    if (Array.isArray(saved.queue)) return saved;
  } catch {
    // Nada guardado, ou armazenamento bloqueado.
  }
  return { snapshot: null, queue: [] };
}

export function usePublicList(token: string) {
  const [saved, setSaved] = useState<Saved>({ snapshot: null, queue: [] });
  const [status, setStatus] = useState<PublicStatus>('loading');
  const [notice, setNotice] = useState('');
  const savedRef = useRef(saved);
  const busy = useRef(false);
  const gone = useRef(false);

  const commit = useCallback(
    (next: Saved) => {
      savedRef.current = next;
      setSaved(next);
      try {
        localStorage.setItem(keyOf(token), JSON.stringify(next));
      } catch {
        // Sem armazenamento: segue só em memória.
      }
    },
    [token],
  );

  const sync = useCallback(async () => {
    if (busy.current || gone.current) return;
    busy.current = true;
    try {
      const sent = savedRef.current.queue.slice(0, BATCH);
      const url = `/api/public/${encodeURIComponent(token)}`;
      const res = await fetch(
        sent.length ? `${url}/ops` : url,
        sent.length
          ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ops: sent }), cache: 'no-store' }
          : { cache: 'no-store' },
      );
      if (res.status === 404) {
        gone.current = true;
        setStatus('gone');
        setSaved({ snapshot: null, queue: [] });
        localStorage.removeItem(keyOf(token));
        void caches?.open(PUBLIC_CACHE).then((c) => c.delete(window.location.pathname));
        return;
      }
      // Lote que o servidor não entende nunca vai passar: descarta, senão trava a fila.
      if (res.status === 400) {
        commit({ ...savedRef.current, queue: savedRef.current.queue.slice(sent.length) });
        setNotice('Uma alteração foi recusada.');
        return;
      }
      if (!res.ok) throw new Error(String(res.status));
      const data = (await res.json()) as { title: string; body: string; rejected?: number };
      // A fila pode ter crescido durante o envio: tira só o que foi enviado.
      commit({ snapshot: { title: data.title, body: data.body }, queue: savedRef.current.queue.slice(sent.length) });
      if (data.rejected) setNotice('Item recusado: longo demais ou lista cheia.');
      setStatus('online');
    } catch {
      // navigator.onLine não é confiável no iOS: a falha do fetch é o sinal.
      setStatus('offline');
    } finally {
      busy.current = false;
    }
  }, [token, commit]);

  useEffect(() => {
    gone.current = false;
    const initial = load(token);
    savedRef.current = initial;
    setSaved(initial);
    void sync();
    const tick = () => {
      if (document.visibilityState === 'visible') void sync();
    };
    const timer = setInterval(tick, POLL_MS);
    document.addEventListener('visibilitychange', tick);
    window.addEventListener('online', tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
      window.removeEventListener('online', tick);
    };
  }, [token, sync]);

  const push = useCallback(
    (op: ItemOp) => {
      setNotice('');
      commit({ ...savedRef.current, queue: [...savedRef.current.queue, op] });
      void sync();
    },
    [commit, sync],
  );

  const body = useMemo(
    () => (saved.snapshot ? applyItemOps(saved.snapshot.body, saved.queue).body : null),
    [saved],
  );

  return { title: saved.snapshot?.title ?? '', body, pending: saved.queue.length, status, notice, push };
}
