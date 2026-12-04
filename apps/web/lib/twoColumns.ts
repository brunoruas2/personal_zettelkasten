'use client';

import { useSyncExternalStore } from 'react';

/** Duas colunas no corpo do Foco (desktop): preferência por aparelho, nunca sincronizada. */
const STORAGE_KEY = 'zettel_two_columns';
const EVENT_NAME = 'zettel-two-columns';

export function getSavedTwoColumns(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function setTwoColumns(on: boolean): void {
  try {
    if (on) localStorage.setItem(STORAGE_KEY, '1');
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // localStorage indisponível (Safari privado): não persiste
  }
  window.dispatchEvent(new CustomEvent(EVENT_NAME));
}

export function toggleTwoColumns(): void {
  setTwoColumns(!getSavedTwoColumns());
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
export function useTwoColumns(): boolean {
  return useSyncExternalStore(subscribe, getSavedTwoColumns, () => false);
}
