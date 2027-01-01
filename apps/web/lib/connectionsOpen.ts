'use client';

import { useSyncExternalStore } from 'react';

/** Barra de conexões do Foco (desktop) aberta: preferência por aparelho, nunca sincronizada. */
const STORAGE_KEY = 'zettel_connections_open';
const EVENT_NAME = 'zettel-connections-open';

function getSaved(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function toggleConnectionsOpen(): void {
  try {
    if (getSaved()) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, '1');
  } catch {
    // localStorage indisponível (Safari privado): não persiste
  }
  window.dispatchEvent(new CustomEvent(EVENT_NAME));
}

function subscribe(onChange: () => void): () => void {
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key === STORAGE_KEY) onChange();
  };
  window.addEventListener(EVENT_NAME, onChange);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(EVENT_NAME, onChange);
    window.removeEventListener('storage', onStorage);
  };
}

// getServerSnapshot: a página passa pelo SSR do Next, onde não há `localStorage`.
export function useConnectionsOpen(): boolean {
  return useSyncExternalStore(subscribe, getSaved, () => false);
}
