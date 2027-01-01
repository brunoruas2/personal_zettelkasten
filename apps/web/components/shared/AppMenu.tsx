'use client';

import { useEffect, useRef } from 'react';
import { useSyncStore } from '../../store/useSyncStore';
import { useAuth } from '../../providers/AuthProvider';
import type { SyncStatus } from '../../lib/sync';
import { keysOf } from '../../lib/shortcuts';
import { useThemeVariant } from './themeVariant';

const SYNC_LABEL: Record<SyncStatus, string> = {
  idle: 'Sincronizado',
  synced: 'Sincronizado',
  syncing: 'Sincronizando…',
  offline: 'Offline',
  error: 'Erro de sincronização',
};

export type MenuAction = 'new' | 'capture' | 'search' | 'refs' | 'tags' | 'types' | 'settings' | 'passkeys' | 'palette';

/** Menu principal do ZK//OS: usuário, sync, ações e sair. */
export function AppMenu({
  status,
  onClose,
  onAction,
}: {
  status: SyncStatus;
  onClose: () => void;
  onAction: (a: MenuAction) => void;
}) {
  const { user, logout } = useAuth();
  const syncNow = useSyncStore((s) => s.syncNow);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    // Adiado: o próprio clique que abriu o menu não pode fechá-lo.
    const t = setTimeout(() => document.addEventListener('pointerdown', onDown), 0);
    document.addEventListener('keydown', onKey);
    return () => {
      clearTimeout(t);
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  const zk = useThemeVariant() === 'zkos';
  const item = zk ? 'zk-menu-item' : 'flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm hover:bg-white/5';
  const items: { action: MenuAction; label: string; hint?: string }[] = [
    { action: 'new', label: 'Novo zettel' },
    { action: 'capture', label: 'Captura rápida', hint: keysOf('capture') },
    { action: 'palette', label: 'Paleta de comandos', hint: keysOf('palette') },
    { action: 'search', label: 'Buscar', hint: keysOf('search') },
    { action: 'refs', label: 'Referências', hint: keysOf('refs') },
    { action: 'tags', label: 'Tags' },
    { action: 'types', label: 'Tipos de zettel' },
    { action: 'settings', label: 'Configurações', hint: keysOf('settings') },
    { action: 'passkeys', label: 'Passkeys' },
  ];

  return (
    <div
      ref={ref}
      role="menu"
      className={
        zk
          ? 'zk-menu absolute left-0 top-full z-50 mt-2 w-64 p-2'
          : 'absolute left-0 top-full mt-2 w-64 rounded-xl border border-white/10 bg-[#0e121a] p-2 text-[#e6e9f0] shadow-2xl'
      }
    >
      <div className="flex items-center gap-3 border-b border-white/10 px-2 pb-3 pt-1">
        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-brand text-sm font-semibold text-white">
          {(user?.username ?? '?').slice(0, 1).toUpperCase()}
        </span>
        <div className="min-w-0">
          <div className="truncate text-sm font-medium">{user?.username ?? '—'}</div>
          <div className="text-xs text-[#8b93a3]">{SYNC_LABEL[status]}</div>
        </div>
      </div>
      <div className="py-1">
        {items.map((it) => (
          <button key={it.action} type="button" role="menuitem" className={item} onClick={() => onAction(it.action)}>
            {it.label}
            {it.hint && <span className="text-[11px] text-[#6f7787]">{it.hint}</span>}
          </button>
        ))}
        <button type="button" role="menuitem" disabled className={zk ? item : `${item} cursor-not-allowed text-[#6f7787] hover:bg-transparent`}>
          Estatísticas — em breve
        </button>
      </div>
      <div className="border-t border-white/10 pt-1">
        <button
          type="button"
          role="menuitem"
          className={item}
          disabled={!syncNow}
          onClick={() => {
            onClose();
            void syncNow?.();
          }}
        >
          Sincronizar agora
        </button>
        <button
          type="button"
          role="menuitem"
          className={zk ? item : `${item} text-red-300`}
          data-danger={zk ? '' : undefined}
          onClick={() => {
            onClose();
            void logout();
          }}
        >
          Sair
        </button>
      </div>
    </div>
  );
}
