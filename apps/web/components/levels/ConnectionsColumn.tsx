'use client';

import { useMemo, useState } from 'react';
import type { ZettelMeta } from '@zettelkasten/core';
import { useZettelStore } from '../../store/useZettelStore';
import { useLinkIndex } from '../../hooks/useLinkIndex';
import { useLevelsEnv } from './LevelsContext';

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
      <div className="zk-display mt-1 text-[length:calc(20px*var(--zk-read-scale,1))] text-zk-dim">LIGA A · {outs.length}</div>
      {outs.map(row)}
      <div className="zk-display mt-2 text-[length:calc(20px*var(--zk-read-scale,1))] text-zk-dim">CITADA POR · {ins.length}</div>
      {ins.map(row)}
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
    <>
      <div className="zk-display mt-2 text-[length:calc(20px*var(--zk-read-scale,1))] text-zk-dim">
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
    </>
  );
}

/** Coluna "Conexões" da janela de Foco (desktop): liga a / citada por. */
export function ConnectionsColumn({ id, onOpen }: { id: string; onOpen: (id: string) => void }) {
  return (
    <aside
      aria-label="Conexões"
      className="flex w-[340px] flex-none flex-col gap-2 overflow-y-auto border-l border-zk-line bg-zk-panel p-[18px]"
    >
      <div className="zk-display text-[length:calc(24px*var(--zk-read-scale,1))] tracking-wider text-zk-amber">// CONEXÕES</div>
      <ConnectionLists id={id} onOpen={onOpen} />
      <div className="flex-1" />
      <p className="zk-display m-0 border border-dashed border-zk-line p-[10px] text-[length:calc(19px*var(--zk-read-scale,1))] leading-tight text-zk-dim" style={{ borderColor: '#2a6f80' }}>
        &gt; todas já estão abertas na mesa. Abaixe para ver no mapa.
      </p>
    </aside>
  );
}
