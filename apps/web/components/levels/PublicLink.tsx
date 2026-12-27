'use client';

import { useCallback, useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { AppModal } from '../shared/AppModal';

export interface PublicLinkState {
  /** `''` = não publicado; `null` = ainda não se sabe (ou sem rede). */
  token: string | null;
  busy: boolean;
  error: string;
  refresh: () => void;
  publish: () => void;
  revoke: () => void;
}

/** Link público do zettel. Só online: publicar e revogar são do servidor. */
export function usePublicLink(zettelId: string | null): PublicLinkState {
  const [state, setState] = useState<{ id: string; token: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const run = useCallback(
    async (method: 'get' | 'put' | 'delete') => {
      if (!zettelId) return;
      const path = `/api/public-links/${encodeURIComponent(zettelId)}`;
      setError('');
      if (method !== 'get') setBusy(true);
      try {
        const res = await (method === 'put' ? api.put(path, {}) : method === 'delete' ? api.delete(path) : api.get(path));
        if (!res.ok) {
          setError(
            res.status === 404 ? 'Este zettel ainda não chegou ao servidor. Sincronize e tente de novo.' : 'O servidor recusou o pedido.',
          );
          return;
        }
        const { token } = (await res.json()) as { token: string };
        setState({ id: zettelId, token });
      } catch {
        setError('Sem conexão com o servidor.');
      } finally {
        setBusy(false);
      }
    },
    [zettelId],
  );

  useEffect(() => {
    void run('get');
  }, [run]);

  return {
    token: state && state.id === zettelId ? state.token : null,
    busy,
    error,
    refresh: useCallback(() => void run('get'), [run]),
    publish: () => void run('put'),
    revoke: () => void run('delete'),
  };
}

export function PublicLinkButton({ published, onClick }: { published: boolean; onClick: () => void }) {
  const label = published ? 'Link público (publicado)' : 'Link público';
  return (
    <button
      type="button"
      className="zk-btn inline-flex items-center justify-center px-3"
      onClick={onClick}
      aria-label={label}
      title={label}
      style={published ? { background: 'var(--zk-green)', borderColor: 'var(--zk-green)', color: 'var(--zk-black)' } : undefined}
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="square" className="h-5 w-5" aria-hidden="true">
        <path d="M10 14l4-4" />
        <path d="M11 7l3-3h3l3 3v3l-3 3" />
        <path d="M13 17l-3 3H7l-3-3v-3l3-3" />
      </svg>
    </button>
  );
}

export function PublicLinkDialog({ link, onClose }: { link: PublicLinkState; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const url = link.token ? `${window.location.origin}/publico/${link.token}` : '';
  const { refresh } = link;
  useEffect(refresh, [refresh]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <AppModal title="Link público" onClose={onClose}>
      <div className="flex flex-col gap-3 p-4 text-[length:calc(20px*var(--zk-read-scale,1))]">
        <p className="m-0 text-zk-dim">
          Quem tiver o link lê este zettel inteiro, marca e adiciona itens, sem login. Não edita nem apaga o resto.
        </p>
        {link.error && <p className="m-0 text-zk-magenta">{link.error}</p>}
        {link.token ? (
          <>
            <input
              readOnly
              value={url}
              aria-label="Endereço público"
              onFocus={(e) => e.currentTarget.select()}
              className="w-full border border-zk-line bg-transparent p-2"
            />
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" className="zk-btn-danger" disabled={link.busy} onClick={link.revoke}>
                Revogar link
              </button>
              <button type="button" className="zk-btn-hot" onClick={() => void copy()}>
                {copied ? 'Copiado' : 'Copiar'}
              </button>
            </div>
          </>
        ) : link.token === '' ? (
          <div className="flex justify-end">
            <button type="button" className="zk-btn-hot" disabled={link.busy} onClick={link.publish}>
              Publicar
            </button>
          </div>
        ) : (
          !link.error && <p className="m-0 text-zk-dim">Carregando…</p>
        )}
      </div>
    </AppModal>
  );
}
