/**
 * Teclas dos atalhos citados como dica no menu (`AppMenu`). Os listeners
 * continuam onde estão (`Levels.tsx`); este arquivo só descreve.
 */
const KEYS: Record<string, string> = {
  palette: 'Ctrl K',
  search: 'Alt B',
  refs: 'Alt R',
  settings: 'Alt ,',
};

/** Teclas de um atalho (`''` se o id não existe). */
export function keysOf(id: string): string {
  return KEYS[id] ?? '';
}
