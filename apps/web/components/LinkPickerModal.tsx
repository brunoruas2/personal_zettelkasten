'use client';

import { useState, useEffect, useRef } from 'react';
import { fuzzyFilter } from '@zettelkasten/core';
import type { LinkType, ZettelMeta as Zettel } from '@zettelkasten/core';
import { isReference } from '../lib/references';

const KINDS: { type?: LinkType; label: string }[] = [
  { label: 'Conhecimento' },
  { type: 'parent-ref', label: 'Pai desta nota' },
  { type: 'source-ref', label: 'Fonte' },
];

interface Props {
  open: boolean;
  zettels: Zettel[];
  onSelect: (zettel: Zettel, type?: LinkType) => void;
  onClose: () => void;
}

export function LinkPickerModal({ open, zettels, onSelect, onClose }: Props) {
  const [query, setQuery] = useState('');
  const [type, setType] = useState<LinkType | undefined>();
  const inputRef = useRef<HTMLInputElement>(null);

  const results = fuzzyFilter(type === 'source-ref' ? zettels.filter((z) => isReference(z.id)) : zettels, query).slice(0, 20);

  useEffect(() => {
    if (open) {
      setQuery('');
      setType(undefined);
      setTimeout(() => inputRef.current?.focus(), 50);
      // iOS ignores overflow:hidden on body. The reliable fix is position:fixed
      // with the scroll offset saved so the page doesn't jump on close.
      const scrollY = window.scrollY;
      document.body.style.position = 'fixed';
      document.body.style.top = `-${scrollY}px`;
      document.body.style.width = '100%';
      return () => {
        document.body.style.position = '';
        document.body.style.top = '';
        document.body.style.width = '';
        window.scrollTo(0, scrollY);
      };
    }
  }, [open]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    if (open) document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="zk-modal-backdrop fixed inset-0 z-50 flex items-end justify-center p-4 sm:items-center"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Inserir Link"
        className="dark zk-modal w-full max-w-md"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="zk-modal-head">
          <h2 className="m-0 truncate text-[inherit] font-normal">Inserir Link</h2>
          <button type="button" onClick={onClose}>
            Cancelar
          </button>
        </div>

        {/* Search */}
        <div className="p-3">
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar zettel..."
            className="w-full border border-zk-line bg-zk-inset px-4 py-2.5 text-sm text-zk-text outline-none placeholder:text-zk-dim focus:border-zk-cyan"
          />
        </div>

        <div role="radiogroup" aria-label="Tipo do link" className="flex flex-wrap gap-x-4 px-5 pb-2 text-xs text-zk-dim">
          {KINDS.map((k) => (
            <label key={k.label} className="flex min-h-[44px] items-center gap-2">
              <input
                type="radio"
                name="link-type"
                className="accent-[var(--zk-cyan)]"
                checked={type === k.type}
                onChange={() => setType(k.type)}
              />
              {k.label}
            </label>
          ))}
        </div>

        {/* Results */}
        <div className="max-h-72 overflow-y-auto overscroll-contain pb-2">
          {results.length === 0 ? (
            <p className="py-10 text-center text-sm text-zk-dim">
              {zettels.length === 0 ? 'Nenhum zettel criado ainda.' : type === 'source-ref' ? 'Nenhuma Referência encontrada.' : 'Nenhum resultado.'}
            </p>
          ) : (
            results.map((z) => (
              <button
                key={z.id}
                onClick={() => { setQuery(''); onSelect(z, type); }}
                className="w-full px-5 py-3.5 text-left hover:bg-[color-mix(in_srgb,var(--zk-cyan)_18%,transparent)]"
              >
                <div className="text-sm text-zk-text">{z.title}</div>
                {z.tags.length > 0 && (
                  <div className="mt-0.5 text-xs text-zk-dim">
                    {z.tags.map((t) => `#${t}`).join(' ')}
                  </div>
                )}
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
