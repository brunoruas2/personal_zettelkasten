'use client';

import { toggleTwoColumns, useTwoColumns } from '../../lib/twoColumns';

/** Alterna o corpo do Foco (desktop) entre uma e duas colunas. Fica antes do PDF. */
export function TwoColumnsButton() {
  const on = useTwoColumns();
  return (
    <button
      type="button"
      className="zk-btn inline-flex items-center justify-center px-3"
      onMouseDown={(e) => e.preventDefault()} // não tira o cursor do editor
      onClick={toggleTwoColumns}
      aria-pressed={on}
      aria-label="Duas colunas"
      title={on ? 'Uma coluna' : 'Duas colunas'}
      style={on ? { background: 'var(--zk-cyan)', color: 'var(--zk-black)' } : undefined}
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="square" strokeLinejoin="miter" className="h-5 w-5" aria-hidden="true">
        <path d="M3 4h7v16H3zM14 4h7v16h-7z" />
      </svg>
    </button>
  );
}
