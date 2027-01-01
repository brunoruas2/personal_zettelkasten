'use client';

import { useState } from 'react';
import type { Level } from '@zettelkasten/core';
import { useLevelsStore } from '../../store/useLevelsStore';
import { useRefsStore } from '../../store/useRefsStore';
import { useSyncStore } from '../../store/useSyncStore';
import type { SyncStatus } from '../../lib/sync';
import { NeonButton } from '../zkos';
import { AppMenu, type MenuAction } from '../shared/AppMenu';
import { useLevelActions } from './actions';
import { useLevelsEnv } from './LevelsContext';
import { zkFont } from '../../lib/readingFontSize';

const SYNC: Record<SyncStatus, { text: string; color: string }> = {
  idle: { text: 'SYNC ■ OK', color: 'var(--zk-green)' },
  synced: { text: 'SYNC ■ OK', color: 'var(--zk-green)' },
  syncing: { text: 'SYNC …', color: 'var(--zk-amber)' },
  offline: { text: 'OFFLINE', color: 'var(--zk-dim)' },
  error: { text: 'SYNC ✕ ERRO', color: '#ff6b6b' },
};

/** Páginas da barra de navegação: os três níveis e a tela de referências. */
type Page = Level | 'refs';
const PAGES: Page[] = ['focus', 'memory', 'map', 'refs'];
const PAGE_LABEL: Record<Page, string> = { focus: 'FOCO', memory: 'MESA', map: 'MAPA', refs: 'REFS' };
const PAGE_KEY: Record<Page, string> = { focus: '1', memory: '2', map: '3', refs: '4' };

/**
 * Barra de sistema do fluxo: marca ZK//OS, busca, nova nota,
 * navegação entre as páginas (desktop), estado do sync e menu (Tags, Configurações, Passkeys…).
 */
export function LevelsTopBar({
  onSearch,
  onNew,
  onMenu,
}: {
  onSearch: () => void;
  onNew: () => void;
  onMenu: (a: MenuAction) => void;
}) {
  const { isMobile, isLandscape } = useLevelsEnv();
  const level = useLevelsStore((s) => s.level);
  const consulted = useLevelsStore((s) => s.consulted.length);
  const refsOpen = useRefsStore((s) => s.open);
  const page: Page = refsOpen ? 'refs' : level;
  const status = useSyncStore((s) => s.status);
  const actions = useLevelActions();
  const [menuOpen, setMenuOpen] = useState(false);

  const sync = SYNC[status];

  const menu = (
    <div className="relative">
      <NeonButton aria-label="Menu" aria-haspopup="menu" aria-expanded={menuOpen} onClick={() => setMenuOpen((v) => !v)} style={{ padding: '0 12px', minWidth: 44 }}>
        ≡
      </NeonButton>
      {menuOpen && (
        <div className="absolute right-0 top-full z-50 mt-2 w-64">
          <AppMenu
            status={status}
            onClose={() => setMenuOpen(false)}
            onAction={(a) => {
              setMenuOpen(false);
              onMenu(a);
            }}
          />
        </div>
      )}
    </div>
  );

  return (
    <header
      data-levels-topbar
      className={`relative z-30 flex flex-none items-center gap-3 border-b-2 border-zk-cyan bg-zk-panel px-3 lg:gap-4 lg:px-5 ${isLandscape ? 'min-h-11' : 'min-h-14'}`}
    >
      <div className={`zk-display tracking-widest text-zk-magenta lg:text-[length:calc(32px*var(--zk-read-scale,1))] ${isLandscape ? 'text-[length:calc(22px*var(--zk-read-scale,1))]' : 'text-[length:calc(28px*var(--zk-read-scale,1))]'}`}>ZK//OS</div>

      {!isMobile && (
        <>
          <button
            type="button"
            onClick={onSearch}
            aria-label="Buscar ou criar nota"
            className="flex min-h-10 w-[300px] min-w-[72px] cursor-text overflow-hidden whitespace-nowrap items-center gap-2 border bg-zk-inset px-3 text-left text-[length:calc(14px*var(--zk-read-scale,1))] text-zk-dim"
            style={{ borderColor: '#2a6f80' }}
          >
            <span className="zk-display text-[length:calc(22px*var(--zk-read-scale,1))] text-zk-green">&gt;</span>
            buscar ou criar nota_
          </button>
          <NeonButton variant="hot" onClick={onNew} style={{ fontSize: zkFont(20) }}>
            + NOVA
          </NeonButton>
          <div aria-hidden="true" className="h-[26px] w-px bg-zk-line" />
          <nav aria-label="Páginas" className="flex min-w-[140px] flex-initial items-center gap-1 overflow-x-auto [flex-shrink:0.2]">
            {PAGES.map((p) => {
              const on = p === page;
              return (
                <button
                  key={p}
                  type="button"
                  aria-current={on ? 'page' : undefined}
                  title={`Alt+${PAGE_KEY[p]}`}
                  onClick={() => void (p === 'refs' ? !on && actions.toggleRefs() : actions.go(p))}
                  className="zk-tab"
                >
                  {p === 'memory' ? `MESA [${consulted}]` : PAGE_LABEL[p]}
                </button>
              );
            })}
          </nav>
        </>
      )}

      <div className="zk-display ml-auto flex items-center gap-3 text-[length:calc(20px*var(--zk-read-scale,1))]" style={{ color: sync.color }} aria-live="polite">
        {!isMobile && sync.text}
        {isMobile && <span aria-label={sync.text} className="h-2.5 w-2.5" style={{ background: sync.color }} />}
        {isMobile && (
          <>
            <NeonButton aria-label="Buscar" onClick={onSearch} style={{ padding: '0 8px', minWidth: 44, fontSize: zkFont(20) }}>
              &gt;_
            </NeonButton>
            <NeonButton aria-label="Nova nota" onClick={onNew} style={{ padding: '0 8px', minWidth: 44 }}>
              +
            </NeonButton>
          </>
        )}
        {menu}
      </div>
    </header>
  );
}
