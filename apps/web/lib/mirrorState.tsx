'use client';

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';

/**
 * Estado local de bloco que precisa ser igual nas duas cópias da esteira de
 * duas colunas (change zkos-duas-colunas-esteira): semitom da cifra, ↩/↔ do
 * código. Sem provedor, cada bloco usa o próprio `useState`, como antes.
 */
interface MirrorStore {
  get: (key: string) => unknown;
  set: (key: string, value: unknown) => void;
}

const MirrorContext = createContext<MirrorStore | null>(null);

export function MirrorStateProvider({ children }: { children: ReactNode }) {
  const [values, setValues] = useState<ReadonlyMap<string, unknown>>(() => new Map());
  const set = useCallback((key: string, value: unknown) => {
    setValues((prev) => {
      if (prev.get(key) === value) return prev;
      const next = new Map(prev);
      next.set(key, value);
      return next;
    });
  }, []);
  const store = useMemo<MirrorStore>(() => ({ get: (k) => values.get(k), set }), [values, set]);
  return <MirrorContext.Provider value={store}>{children}</MirrorContext.Provider>;
}

type Updater<T> = T | ((prev: T) => T);

/** `useState` que, dentro de `MirrorStateProvider`, é compartilhado por chave. */
export function useMirrorState<T>(key: string, initial: T): [T, (u: Updater<T>) => void] {
  const store = useContext(MirrorContext);
  const [local, setLocal] = useState<T>(initial);
  const stored = store?.get(key);
  const value = store ? (stored === undefined ? initial : (stored as T)) : local;
  const setValue = useCallback(
    (u: Updater<T>) => {
      if (!store) {
        setLocal(u);
        return;
      }
      const cur = store.get(key);
      const prev = cur === undefined ? initial : (cur as T);
      store.set(key, typeof u === 'function' ? (u as (p: T) => T)(prev) : u);
    },
    // `initial` é constante por bloco.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [store, key],
  );
  return [value, setValue];
}
