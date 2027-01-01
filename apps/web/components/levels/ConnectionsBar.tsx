'use client';

import { useMemo, useState } from 'react';
import type { ZettelMeta } from '@zettelkasten/core';
import { useZettelStore } from '../../store/useZettelStore';
import { useLinkIndex } from '../../hooks/useLinkIndex';
import { toggleConnectionsOpen, useConnectionsOpen } from '../../lib/connectionsOpen';
import { useLevelsEnv } from './LevelsContext';

/** Um grupo da lista: título e itens empilhados. */
const GROUP = 'flex min-w-0 flex-col gap-2';

/** Itens de fonte mostrados antes de "+ N". */
const SOURCES_SHOWN = 6;

/** "Liga a", "Citada por" e os grupos de fonte de um zettel (tags excluídas do mapa ficam de fora). */
export function ConnectionLists({ id, onOpen }: { id: string; onOpen: (id: string) => void }) {
  const index = useLinkIndex();
  const excluded = useZettelStore((s) => s.graphExcludedTags);
  const { accentOf } = useLevelsEnv();

  const { outs, ins, sources, derived } = useMemo(() => {
    const ex = new Set(excluded);
    const keep = (z: ZettelMeta) => ex.size === 0 || !z.tags.some((t) => ex.has(t));
    return {
      outs: index.outgoing(id).filter(keep),
      ins: index.incoming(id).filter(keep),
      sources: index.sources(id).filter(keep),
      derived: index.derived(id).filter(keep),
    };
  }, [index, id, excluded]);

  const row = (z: ZettelMeta) => (
    <button key={z.id} type="button" className="zk-row text-[13.5px] leading-snug" onClick={() => onOpen(z.id)}>
      <span
        aria-hidden="true"
        className="h-[10px] w-[10px] flex-none"
        style={{ background: accentOf(z.id) }}
      />
      <span className="min-w-0 break-words [overflow-wrap:anywhere]">{z.title.trim() || 'Sem título'}</span>
    </button>
  );

  return (
    <>
      <div className={GROUP}>
        <div className="zk-display text-[length:calc(20px*var(--zk-read-scale,1))] text-zk-dim">LIGA A · {outs.length}</div>
        {outs.map(row)}
      </div>
      <div className={GROUP}>
        <div className="zk-display text-[length:calc(20px*var(--zk-read-scale,1))] text-zk-dim">CITADA POR · {ins.length}</div>
        {ins.map(row)}
      </div>
      <SourceGroup key={`f:${id}`} label="FONTES" items={sources} onOpen={onOpen} />
      <SourceGroup key={`n:${id}`} label="NASCERAM DAQUI" items={derived} onOpen={onOpen} />
    </>
  );
}

/** Relação de fonte (`[[@fonte]]`): borda tracejada e marcador vazado. Some vazio. */
function SourceGroup({ label, items, onOpen }: { label: string; items: ZettelMeta[]; onOpen: (id: string) => void }) {
  const [expanded, setExpanded] = useState(false);
  if (items.length === 0) return null;
  const shown = expanded ? items : items.slice(0, SOURCES_SHOWN);
  return (
    <div className={GROUP}>
      <div className="zk-display text-[length:calc(20px*var(--zk-read-scale,1))] text-zk-dim">
        {label} · {items.length}
      </div>
      {shown.map((z) => (
        <button
          key={z.id}
          type="button"
          className="zk-row zk-row-source text-[length:calc(13.5px*var(--zk-read-scale,1))] leading-snug"
          onClick={() => onOpen(z.id)}
        >
          <span aria-hidden="true" className="h-[10px] w-[10px] flex-none border border-solid border-zk-source" />
          <span className="min-w-0 break-words [overflow-wrap:anywhere]">{z.title.trim() || 'Sem título'}</span>
        </button>
      ))}
      {shown.length < items.length && (
        <button
          type="button"
          className="zk-row zk-row-source text-[length:calc(13.5px*var(--zk-read-scale,1))]"
          aria-expanded={false}
          onClick={() => setExpanded(true)}
        >
          + {items.length - shown.length}
        </button>
      )}
    </div>
  );
}

/** Barra "Conexões" embaixo da janela de Foco (desktop), recolhível. */
export function ConnectionsBar({ id, count, onOpen }: { id: string; count: number; onOpen: (id: string) => void }) {
  const open = useConnectionsOpen();
  return (
    <section aria-label="Conexões" className="flex-none border-t border-zk-line bg-zk-panel">
      <button
        type="button"
        aria-expanded={open}
        // Não tira o cursor do editor.
        onMouseDown={(e) => e.preventDefault()}
        onClick={toggleConnectionsOpen}
        className="zk-display flex min-h-[40px] w-full items-center justify-between px-4 text-left text-[length:calc(20px*var(--zk-read-scale,1))] tracking-wider text-zk-amber"
      >
        <span>// CONEXÕES · {count}</span>
        <span aria-hidden="true">{open ? '▾' : '▸'}</span>
      </button>
      {open && (
        <div className="grid max-h-[40vh] grid-cols-[repeat(auto-fit,minmax(260px,1fr))] items-start gap-4 overflow-y-auto px-4 pb-4">
          <ConnectionLists id={id} onOpen={onOpen} />
        </div>
      )}
    </section>
  );
}
