'use client';

import { useParams } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { PUBLIC_ITEM_MAX_CHARS, fencedLines, itemLabel, parseTaskItems } from '@zettelkasten/core';
import { PUBLIC_CACHE, usePublicList } from '../../../lib/publicList';

/** Texto simples da linha: sem store, imagem autenticada nem wiki link clicável. */
function plain(line: string): string {
  return itemLabel(
    line
      .replace(/!\[[^\]]*\]\(zk:[^)]*\)/g, '[imagem]')
      .replace(/\[\[[\^@]?([^\]|]*)(?:\|([^\]]*))?\]\]/g, (_, title: string, label?: string) => label ?? title)
      .replace(/(\*\*|~~|`)/g, ''),
  );
}

export default function PublicZettelPage() {
  const { token } = useParams<{ token: string }>();
  const { title, body, pending, status, notice, push } = usePublicList(token);
  const [draft, setDraft] = useState('');

  useEffect(() => {
    // O manifest tem start_url "/": "Adicionar à tela de início" abriria o login.
    document.querySelector('link[rel="manifest"]')?.remove();
    // Na primeira visita o SW ainda não controla a página: ela mesma se guarda.
    void globalThis.caches
      ?.open(PUBLIC_CACHE)
      .then((c) => c.add(window.location.pathname))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (title) document.title = title;
  }, [title]);

  const rows = useMemo(() => {
    if (body === null) return [];
    const lines = body.split('\n');
    const fenced = fencedLines(lines);
    const items = new Map(parseTaskItems(body).map((i) => [i.line, i]));
    return lines.map((line, n) => ({ n, line, item: items.get(n), code: fenced[n] }));
  }, [body]);

  const add = (e: React.FormEvent) => {
    e.preventDefault();
    const text = draft.trim();
    if (!text) return;
    push({ op: 'add', text });
    setDraft('');
  };

  const message =
    status === 'gone'
      ? 'Link indisponível.'
      : body === null
        ? status === 'offline'
          ? 'Sem sinal. Abra este link uma vez com internet.'
          : 'Carregando…'
        : '';

  return (
    <div className="zk-root zk-desk zk-public fixed inset-0 flex flex-col text-[22px]">
      {message ? (
        <p className="m-auto px-6 text-center text-zk-dim">{message}</p>
      ) : (
        <>
          <header className="border-b border-zk-line bg-[color:var(--zk-bg-panel)] px-4 py-3">
            <h1 className="m-0 text-[30px] font-normal leading-tight">{title}</h1>
            <p role="status" className="m-0 text-[18px] text-zk-dim">
              {status === 'offline'
                ? `Sem sinal. ${pending ? `${pending} alteração(ões) aguardando envio.` : 'Mostrando a última lista.'}`
                : notice || 'Atualiza sozinha.'}
            </p>
          </header>
          <main className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-2">
            <div className="mx-auto max-w-xl">
              {rows.map(({ n, line, item, code }) => {
                if (item) {
                  return (
                    <label
                      key={n}
                      className="flex min-h-[48px] cursor-pointer items-center gap-3 border-b border-zk-line py-1"
                      style={{ paddingLeft: item.indent.length * 10 }}
                    >
                      <input
                        type="checkbox"
                        checked={item.checked}
                        onChange={() => push({ op: 'set', text: item.text, nth: item.nth, checked: !item.checked })}
                        className="h-6 w-6 flex-none accent-[color:var(--zk-green)]"
                      />
                      <span className={`break-words ${item.checked ? 'text-zk-dim line-through' : ''}`}>{plain(item.text)}</span>
                    </label>
                  );
                }
                if (code) return /^\s*(```|~~~)/.test(line) ? null : <pre key={n} className="m-0 whitespace-pre-wrap">{line}</pre>;
                const heading = /^#{1,6}\s+(.*)$/.exec(line);
                if (heading) return <h2 key={n} className="mb-1 mt-4 text-[26px] font-normal">{plain(heading[1])}</h2>;
                if (!line.trim()) return <div key={n} className="h-2" />;
                return <p key={n} className="m-0 break-words py-0.5">{plain(line)}</p>;
              })}
            </div>
          </main>
          <form
            onSubmit={add}
            className="flex gap-2 border-t border-zk-line bg-[color:var(--zk-bg-panel)] p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
          >
            <input
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              maxLength={PUBLIC_ITEM_MAX_CHARS}
              placeholder="Novo item"
              aria-label="Novo item"
              enterKeyHint="send"
              className="min-w-0 flex-1 border border-zk-line bg-transparent px-3 py-2"
            />
            <button type="submit" className="zk-btn-hot">
              Adicionar
            </button>
          </form>
        </>
      )}
    </div>
  );
}
