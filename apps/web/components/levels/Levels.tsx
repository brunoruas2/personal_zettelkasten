'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { trailStep, type Level } from '@zettelkasten/core';
import { useLevelsStore } from '../../store/useLevelsStore';
import { useZettelStore } from '../../store/useZettelStore';
import { useDeleteRequestStore } from '../../store/useDeleteRequestStore';
import { DeleteZettelModal } from '../shared/DeleteZettelModal';
import { ExportScopeModal } from '../ExportScopeModal';
import { useExportRequestStore } from '../../store/useExportRequestStore';
import { NeonButton, Vignette } from '../zkos';
import { AppModal } from '../shared/AppModal';
import { SearchModal, type SearchFilters } from '../shared/SearchModal';
import { QuickCapture } from '../shared/QuickCapture';
import { ThemeVariantContext } from '../shared/themeVariant';
import { CommandPalette, type PaletteAction } from '../shared/CommandPalette';
import type { MenuAction } from '../shared/AppMenu';
import { SettingsPanel } from '../panels/SettingsPanel';
import { TagsPanel } from '../panels/TagsPanel';
import { PasskeysPanel } from '../panels/PasskeysPanel';
import { TypesPanel } from '../panels/TypesPanel';
import { useTypesStore } from '../../store/useTypesStore';
import { FocusScreen } from './FocusScreen';
import { MemoryScreen, MemoryList } from './MemoryScreen';
import { MapScreen } from './MapScreen';
import { ReferencesScreen } from './ReferencesScreen';
import { useRefsStore } from '../../store/useRefsStore';
import { GrowthPopup } from './GrowthPopup';
import { LevelsTopBar } from './LevelsTopBar';
import { LevelsEnvProvider, useLevelsEnv } from './LevelsContext';
import { useLevelsSync } from './useLevelsSync';
import { useLevelActions, deleteFromLevels } from './actions';
import { captureNote, createNote } from './newNote';
import { getSavedTwoColumns } from '../../lib/twoColumns';
import { useReadingScale, zkFont } from '../../lib/readingFontSize';

/**
 * Contêineres com `overflow-clip` não rolam nem por código, mas se algum navegador
 * ainda os rolar (scrollIntoView ao focar o editor), devolve a posição a 0: a
 * navegação entre níveis é só `translateY`, então o scroll deles é sempre 0.
 */
const keepUnscrolled = (e: React.UIEvent<HTMLElement>) => {
  const t = e.currentTarget;
  if (t.scrollTop !== 0 || t.scrollLeft !== 0) {
    t.scrollTop = 0;
    t.scrollLeft = 0;
  }
};
import { useAgentActivityStore } from '../../store/useAgentActivityStore';

const LEVEL_KEYS: Record<string, Level> = { Digit1: 'focus', Digit2: 'memory', Digit3: 'map' };

const TRACK_TRANSITION ='transform .8s cubic-bezier(.7,0,.2,1)';

/** Fluxo Foco → Mesa → Mapa (spec level-navigation). Desktop: duas telas empilhadas; celular: três. */
export function Levels() {
  return (
    <ThemeVariantContext.Provider value="zkos">
      <LevelsEnvProvider>
        <LevelsInner />
      </LevelsEnvProvider>
    </ThemeVariantContext.Provider>
  );
}

type Toast = { msg: string; action?: { label: string; run: () => void } };

/** A−/A+ vale para todo texto do ZK//OS (spec reading-font-size): a variável fica no
 *  `<html>`, não no `.zk-root`, para alcançar os portais (popups do editor, menu de
 *  tabela, menus) que ficam no `body`. A galáxia não lê a variável. */
function useRootReadingScale() {
  const scale = useReadingScale();
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.style.setProperty('--zk-read-scale', String(scale / 100));
    return () => {
      root.style.removeProperty('--zk-read-scale');
    };
  }, [scale]);
}

function LevelsInner() {
  useLevelsSync();
  useRootReadingScale();
  const { isMobile, isLandscape, data } = useLevelsEnv();
  const editing = useLevelsStore((s) => s.editing);
  const actions = useLevelActions();
  const [search, setSearch] = useState<SearchFilters | null>(null);
  const [modal, setModal] = useState<'settings' | 'tags' | 'types' | 'passkeys' | null>(null);
  const [capture, setCapture] = useState(false);
  const [palette, setPalette] = useState(false);
  const [toast, setToast] = useState<Toast | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const focusId = useLevelsStore((s) => s.focusId);
  const canBack = useLevelsStore((s) => trailStep(s, -1) !== null);
  const canForward = useLevelsStore((s) => trailStep(s, 1) !== null);
  const zettels = useZettelStore((s) => s.zettels);
  const deleteId = useDeleteRequestStore((s) => s.id);
  const clearDelete = useDeleteRequestStore((s) => s.clear);
  const exportId = useExportRequestStore((s) => s.id);
  const clearExport = useExportRequestStore((s) => s.clear);
  const deleteMeta = useMemo(() => (deleteId ? (zettels.find((z) => z.id === deleteId) ?? null) : null), [deleteId, zettels]);

  const types = useTypesStore((s) => s.types);

  const showToast = useCallback((msg: string, action?: Toast['action']) => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast({ msg, action });
    toastTimer.current = setTimeout(() => setToast(null), 5000);
  }, []);

  // Tempo real: atividade do agente vira toast com "Abrir" (leva ao Foco).
  const agentToast = useAgentActivityStore((s) => s.toast);
  useEffect(() => {
    if (!agentToast) return;
    const { text, openId } = agentToast;
    showToast(text, openId ? { label: 'Abrir', run: () => void actions.focus(openId) } : undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agentToast?.seq]);

  const onNew = useCallback(
    () => void createNote({ explicitEdit: isMobile || getSavedTwoColumns() }).catch(() => showToast('Não foi possível criar o zettel')),
    [showToast, isMobile],
  );

  const onMenu = useCallback(
    (a: MenuAction) => {
      if (a === 'new') onNew();
      else if (a === 'capture') setCapture(true);
      else if (a === 'search') setSearch({});
      else if (a === 'palette') setPalette(true);
      else if (a === 'refs') void actions.toggleRefs();
      else if (a === 'tags' || a === 'types' || a === 'settings' || a === 'passkeys') setModal(a);
    },
    [onNew, actions],
  );

  const overlayOpen = !!search || !!modal || capture || palette || !!deleteMeta || !!exportId;

  // Atalhos globais: Alt+B busca, Ctrl/⌘+K paleta, Alt+, configurações, Alt+Z / Alt+Shift+Z volta e avança no histórico do Foco, Alt+1/2/3 níveis, Alt+4 referências.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const level = LEVEL_KEYS[e.code];
      if (level && e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
        e.preventDefault();
        if (!overlayOpen) void actions.go(level);
      } else if (e.altKey && e.code === 'KeyB' && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        setSearch({});
      } else if ((e.ctrlKey || e.metaKey) && e.code === 'KeyK' && !e.altKey) {
        e.preventDefault();
        setPalette((v) => !v);
      } else if (e.altKey && e.code === 'Comma' && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        setModal('settings');
      } else if (e.altKey && e.code === 'Digit4' && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
        e.preventDefault();
        if (!overlayOpen && !e.repeat && !useRefsStore.getState().open) void actions.toggleRefs();
      } else if (e.altKey && e.code === 'KeyZ' && !e.ctrlKey && !e.metaKey && !e.repeat) {
        const lv = useLevelsStore.getState();
        if (overlayOpen || useRefsStore.getState().open || lv.level !== 'focus' || lv.editing) return;
        // Folha de papel: com o cursor no editor ou num campo, Alt+Z é do texto.
        const t = e.target as HTMLElement | null;
        if (t?.closest?.('input, textarea, select, [contenteditable="true"], .ProseMirror')) return;
        const delta = e.shiftKey ? 1 : -1;
        if (trailStep(lv, delta) === null) return;
        e.preventDefault();
        void actions.step(delta);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [actions, overlayOpen]);

  const paletteActions: PaletteAction[] = [
    { id: 'new', label: 'Novo zettel', run: onNew },
    // Um atalho por tipo: o zettel nasce com o template e a atribuição do tipo.
    ...types.slice(0, 12).map((t) => ({
      id: `new-${t.id}`,
      label: `Novo zettel: ${t.icon} ${t.name}`,
      run: () => void createNote({ explicitEdit: isMobile || getSavedTwoColumns(), typeId: t.id }).catch(() => showToast('Não foi possível criar o zettel')),
    })),
    { id: 'capture', label: 'Captura rápida', run: () => setCapture(true) },
    { id: 'search', label: 'Buscar', keys: 'Alt+B', run: () => setSearch({}) },
    ...(canBack ? [{ id: 'prev', label: 'Voltar ao zettel anterior', keys: 'Alt+Z', run: () => void actions.step(-1) }] : []),
    ...(canForward ? [{ id: 'next', label: 'Avançar ao zettel seguinte', keys: 'Alt+Shift+Z', run: () => void actions.step(1) }] : []),
    { id: 'lv-focus', label: 'Ir para o Foco', keys: 'Alt+1', run: () => void actions.go('focus') },
    { id: 'lv-memory', label: 'Ir para a Mesa', keys: 'Alt+2', run: () => void actions.go('memory') },
    { id: 'lv-map', label: 'Ir para o Mapa', keys: 'Alt+3', run: () => void actions.go('map') },
    { id: 'refs', label: 'Ir para as Referências', keys: 'Alt+4', run: () => void (useRefsStore.getState().open || actions.toggleRefs()) },
    ...(focusId ? [{ id: 'delete-focus', label: 'Apagar zettel em foco', run: () => void actions.requestDelete(focusId) }] : []),
    ...(focusId ? [{ id: 'export-focus', label: 'Exportar PDF do zettel em foco', run: () => void actions.requestExport(focusId) }] : []),
    { id: 'tags', label: 'Tags', run: () => setModal('tags') },
    { id: 'types', label: 'Tipos de zettel', run: () => setModal('types') },
    { id: 'settings', label: 'Configurações', keys: 'Alt+,', run: () => setModal('settings') },
    { id: 'passkeys', label: 'Passkeys', run: () => setModal('passkeys') },
  ];

  return (
    <div className="zk-root fixed inset-0 flex flex-col overflow-clip" onScroll={keepUnscrolled} style={{ height: '100dvh' }} data-mobile={isMobile ? '' : undefined}>
      {/* Paisagem curta + edição: só o editor e a barra de formatação (o slot do filho fica, o resto da árvore não remonta). */}
      {!(isLandscape && editing !== null) && <LevelsTopBar onSearch={() => setSearch({})} onNew={onNew} onMenu={onMenu} />}
      <div className="relative min-h-0 flex-1 overflow-clip" onScroll={keepUnscrolled}>{isMobile ? <MobileLevels /> : <DesktopLevels />}</div>
      <Vignette />
      <GrowthPopup />

      {toast && (
        <div role="status" aria-live="polite" className="zk-win absolute bottom-20 left-1/2 z-50 -translate-x-1/2 flex-row items-center gap-3 px-4 py-2 text-[length:calc(14px*var(--zk-read-scale,1))]">
          {toast.msg}
          {toast.action && (
            <NeonButton
              onClick={() => {
                toast.action?.run();
                setToast(null);
              }}
              style={{ minHeight: 32 }}
            >
              {toast.action.label}
            </NeonButton>
          )}
        </div>
      )}

      {search && (
        <AppModal title="Busca" onClose={() => setSearch(null)} wide>
          <SearchModal
            initial={search}
            placeOf={data.ready ? data.placeOf : undefined}
            onClose={() => setSearch(null)}
            onOpen={(id) => {
              setSearch(null);
              void actions.focus(id);
            }}
            onFocus={(id) => {
              setSearch(null);
              void actions.focus(id);
            }}
            onTag={(tag) => setSearch({ tags: [tag] })}
          />
        </AppModal>
      )}
      {capture && (
        <AppModal title="Captura rápida" onClose={() => setCapture(false)}>
          <QuickCapture
            onSubmit={(text) => {
              setCapture(false);
              void captureNote(text).then((z) => {
                if (z) showToast('Capturado', { label: 'Abrir', run: () => void actions.focus(z.id) });
              });
            }}
          />
        </AppModal>
      )}
      {palette && (
        <AppModal title="Paleta de comandos" onClose={() => setPalette(false)}>
          <CommandPalette
            actions={paletteActions}
            onClose={() => setPalette(false)}
            onZettel={(id) => void actions.focus(id)}
            onZettelFocus={(id) => void actions.focus(id)}
            onTag={(tag) => setSearch({ tags: [tag] })}
          />
        </AppModal>
      )}
      {deleteMeta && (
        <DeleteZettelModal
          meta={deleteMeta}
          onCancel={clearDelete}
          onConfirm={() => {
            clearDelete();
            void deleteFromLevels(deleteMeta.id);
          }}
        />
      )}
      {exportId && (
        <ExportScopeModal open zettelId={exportId} onClose={clearExport} />
      )}
      {modal === 'settings' && (
        <AppModal title="Configurações" onClose={() => setModal(null)}>
          <SettingsPanel embedded />
        </AppModal>
      )}
      {modal === 'tags' && (
        <AppModal title="Tags" onClose={() => setModal(null)}>
          <TagsPanel
            embedded
            onTag={(tag) => {
              setModal(null);
              setSearch({ tags: [tag] });
            }}
          />
        </AppModal>
      )}
      {modal === 'types' && (
        <AppModal title="Tipos de zettel" onClose={() => setModal(null)}>
          <TypesPanel embedded />
        </AppModal>
      )}
      {modal === 'passkeys' && (
        <AppModal title="Passkeys" onClose={() => setModal(null)}>
          <PasskeysPanel embedded />
        </AppModal>
      )}
    </div>
  );
}

/** Desktop: tela 1 = Foco; tela 2 = Mapa acima, Mesa abaixo. Transição vertical. */
function DesktopLevels() {
  const level = useLevelsStore((s) => s.level);
  const focusId = useLevelsStore((s) => s.focusId);
  const consulted = useLevelsStore((s) => s.consulted);
  const maximized = level === 'map';
  const actions = useLevelActions();
  const zettels = useZettelStore((s) => s.zettels);
  const focusTitle = useMemo(() => zettels.find((z) => z.id === focusId)?.title.trim() || 'Sem título', [zettels, focusId]);
  const second = level !== 'focus';
  const refsOpen = useRefsStore((s) => s.open);

  // Esc volta do mapa expandido (nível Mapa) à Mesa (fora de campo de texto e sem edição).
  useEffect(() => {
    if (!maximized) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      if (useLevelsStore.getState().editing !== null || useRefsStore.getState().open) return;
      void actions.go('memory');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [maximized, actions]);

  return (
    <>
    <div
      inert={refsOpen}
      className="zk-levels-track absolute inset-x-0 top-0"
      style={{ height: '200%', transform: `translateY(${second ? '-50%' : '0'})`, transition: TRACK_TRANSITION }}
    >
      <section aria-label="Foco" aria-hidden={second} className="zk-desk relative h-1/2 overflow-hidden">
        <div className="absolute inset-x-6 bottom-[68px] top-5">
          <FocusScreen />
        </div>
        <div className="absolute inset-x-0 bottom-3 flex justify-center">
          <NeonButton variant="hot" onClick={() => void actions.go('memory')} style={{ fontSize: zkFont(24), minHeight: 50, padding: '0 28px' }}>
            ▼ ABAIXAR PARA A MESA [{consulted.length}]
          </NeonButton>
        </div>
      </section>

      <section aria-label="Mesa e Mapa" aria-hidden={!second} className="zk-desk relative h-1/2 overflow-hidden">
        <div className="absolute inset-x-0 top-3 flex justify-center">
          <NeonButton variant="hot" onClick={() => void actions.go('focus')} style={{ fontSize: zkFont(21) }}>
            ▲ SUBIR AO FOCO · {focusTitle.toUpperCase()}
          </NeonButton>
        </div>
        <div className="absolute inset-x-6 bottom-5 top-16 flex gap-5">
          <div className={maximized ? 'flex min-w-0 flex-1 flex-col' : 'flex w-[42%] min-w-0 flex-none flex-col gap-4'}>
            <div className="min-h-0 flex-1">
              <MapScreen />
            </div>
            {!maximized && (
              <div className="flex h-[34%] min-h-0 flex-none flex-col">
                <MemoryList />
              </div>
            )}
          </div>
          {!maximized && (
            <div className="min-w-0 flex-1">
              <MemoryScreen />
            </div>
          )}
        </div>
      </section>
    </div>
    {refsOpen && <ReferencesScreen />}
    </>
  );
}

const MOBILE_LEVELS = ['focus', 'memory', 'map'] as const;
const MOBILE_PAGES = [...MOBILE_LEVELS, 'refs'] as const;

/** Celular: três telas (Foco, Mesa, Mapa), a de referências por cima e barra fixa embaixo. */
function MobileLevels(): ReactNode {
  const level = useLevelsStore((s) => s.level);
  const editing = useLevelsStore((s) => s.editing);
  const consulted = useLevelsStore((s) => s.consulted);
  const { isLandscape } = useLevelsEnv();
  const actions = useLevelActions();
  const refsOpen = useRefsStore((s) => s.open);
  const idx = MOBILE_LEVELS.indexOf(level);
  const labels = { focus: 'FOCO', memory: `MESA [${consulted.length}]`, map: 'MAPA', refs: 'REFS' } as const;

  return (
    <div className={`absolute inset-0 flex ${isLandscape ? 'flex-row' : 'flex-col'}`}>
      <div className="relative min-h-0 min-w-0 flex-1 overflow-clip" onScroll={keepUnscrolled}>
        <div
          inert={refsOpen}
          className="zk-levels-track absolute inset-x-0 top-0"
          style={{ height: '300%', transform: `translateY(-${(idx * 100) / 3}%)`, transition: TRACK_TRANSITION }}
        >
          <section aria-label="Foco" aria-hidden={level !== 'focus'} className="zk-desk h-1/3 overflow-clip p-2" onScroll={keepUnscrolled}>
            <FocusScreen />
          </section>
          <section aria-label="Mesa" aria-hidden={level !== 'memory'} className="zk-desk h-1/3 overflow-clip p-2" onScroll={keepUnscrolled}>
            <MemoryScreen />
          </section>
          <section aria-label="Mapa" aria-hidden={level !== 'map'} className="zk-desk h-1/3 overflow-clip p-2" onScroll={keepUnscrolled}>
            <MapScreen />
          </section>
        </div>
        {refsOpen && <ReferencesScreen />}
      </div>
      {/* Em edição a barra de formatação do editor ocupa o rodapé. */}
      {editing === null && (
        <nav
          aria-label="Níveis"
          className={
            isLandscape
              ? 'order-first flex flex-none flex-col gap-[6px] bg-zk-bg py-2 pl-[max(8px,env(safe-area-inset-left))] pr-1'
              : 'flex h-[72px] flex-none gap-[6px] bg-zk-bg px-2 pb-[max(8px,env(safe-area-inset-bottom))] pt-2'
          }
        >
          {MOBILE_PAGES.map((l) => {
            const on = l === (refsOpen ? 'refs' : level);
            return (
              <button
                key={l}
                type="button"
                aria-current={on ? 'page' : undefined}
                onClick={() => void (l === 'refs' ? !on && actions.toggleRefs() : actions.go(l))}
                className={`zk-display flex-1 border text-[length:calc(20px*var(--zk-read-scale,1))] leading-none ${isLandscape ? 'w-11' : 'min-h-[56px]'}`}
                style={{
                  ...(isLandscape ? { writingMode: 'vertical-rl', transform: 'rotate(180deg)' } : null),
                  borderColor: 'var(--zk-cyan)',
                  background: on ? 'var(--zk-cyan)' : 'var(--zk-bg-panel)',
                  color: on ? 'var(--zk-black)' : 'var(--zk-cyan)',
                }}
              >
                {labels[l]}
              </button>
            );
          })}
        </nav>
      )}
    </div>
  );
}
