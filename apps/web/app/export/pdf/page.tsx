'use client';

import { Suspense, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useZettelStore } from '../../../store/useZettelStore';
import { useOfflineRouter } from '../../../hooks/useOfflineRouter';
import { MarkdownRenderer } from '../../../components/MarkdownRenderer';
import type { ZettelMeta } from '@zettelkasten/core';

const PRINT_TIMEOUT_MS = 20000;
const POLL_INTERVAL_MS = 150;

function formatDate(ms: number) {
  return new Date(ms).toLocaleDateString('pt-BR', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  });
}

function ExportPdfContent() {
  const searchParams = useSearchParams();
  const offlineRouter = useOfflineRouter();
  const { zettels, controller } = useZettelStore();
  // Corpos lidos do IndexedDB só para os zettels escolhidos: a lista global
  // não carrega corpos (zettel-index).
  const [bodies, setBodies] = useState<Map<string, string> | null>(null);
  const [pendingCount, setPendingCount] = useState(1);
  const [printed, setPrinted] = useState(false);
  const printedRef = useRef(false);

  const idsParam = searchParams.get('ids');
  let selected: ZettelMeta[];
  if (idsParam) {
    const ids = idsParam.split(',').map((s) => s.trim()).filter(Boolean);
    const byId = new Map(zettels.map((z) => [z.id, z]));
    selected = ids.map((id) => byId.get(id)).filter((z): z is ZettelMeta => !!z);
  } else {
    selected = zettels;
  }

  const doPrint = () => {
    if (printedRef.current) return;
    printedRef.current = true;
    setPrinted(true);
    window.print();
  };

  const selectedKey = selected.map((z) => z.id).join(',');
  useEffect(() => {
    if (!controller) return;
    let cancelled = false;
    void controller.getBodies(selectedKey ? selectedKey.split(',') : []).then((map) => {
      if (!cancelled) setBodies(map);
    });
    return () => {
      cancelled = true;
    };
  }, [controller, selectedKey]);

  useEffect(() => {
    // Só começa a contar os diagramas depois que os corpos estão na tela.
    if (!bodies) return;
    const start = Date.now();
    const interval = setInterval(() => {
      const loading = document.querySelectorAll('[data-render-state="loading"]').length;
      setPendingCount(loading);
      if (loading === 0 || Date.now() - start > PRINT_TIMEOUT_MS) {
        clearInterval(interval);
        doPrint();
      }
    }, POLL_INTERVAL_MS);
    return () => clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected.length, bodies]);

  return (
    // Tela no tema ZK//OS; cada zettel numa folha clara `.zk-paper` (zkos.css), que
    // redefine os tokens para tons de papel. `--zk-read-scale` não existe nesta rota
    // (só o Levels a escreve), então o corpo sai na escala 1.
    <div className="zk-root zk-desk min-h-screen">
      <div className="zk-export-bar no-print">
        <div className="zk-export-status">
          {printed
            ? 'Escolha "Salvar como PDF" na janela de impressão.'
            : !bodies
            ? 'Carregando zettels…'
            : `Preparando PDF… ${pendingCount} diagrama${pendingCount === 1 ? '' : 's'} renderizando`}
        </div>
        <div className="flex items-center gap-3">
          <button type="button" onClick={doPrint} className="zk-btn-hot">
            IMPRIMIR AGORA
          </button>
          <button type="button" onClick={() => offlineRouter.push('/')} className="zk-btn">
            VOLTAR
          </button>
        </div>
      </div>

      <div className="zk-export-pages mx-auto max-w-3xl px-4 py-8">
        {selected.length === 0 && (
          <p className="zk-export-status">Nenhum zettel encontrado para exportar.</p>
        )}
        {selected.map((zettel, idx) => (
          <article
            key={zettel.id}
            style={idx < selected.length - 1 ? { breakAfter: 'page' } : undefined}
            className="zk-paper mb-8"
          >
            <h1 className="zk-paper-title">{zettel.title}</h1>
            <div className="zk-paper-meta">
              {zettel.tags.length > 0 && <span>{zettel.tags.map((tag) => `#${tag}`).join(' ')}</span>}
              <span>Criado em {formatDate(zettel.createdAt)}</span>
              <span>· Atualizado em {formatDate(zettel.updatedAt)}</span>
            </div>
            <div className="zk-md">
              <MarkdownRenderer body={bodies?.get(zettel.id) ?? ''} onLinkPress={() => {}} disableWikiLinks />
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}

export default function ExportPdfPage() {
  return (
    <Suspense>
      <ExportPdfContent />
    </Suspense>
  );
}
