'use client';

import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { type Editor, useEditorState } from '@tiptap/react';
import { firstLine, formatLink, type LinkType, type Zettel } from '@zettelkasten/core';
import { useZettelStore } from '../../store/useZettelStore';
import { TipTapEditor, type TipTapEditorHandle } from '../TipTapEditor';
import { TagInput } from '../TagInput';
import { DrawingEditHost } from '../../hooks/useDrawingEditHost';
import { MobileFormattingToolbar, TOOLBAR_HEIGHT } from '../MobileFormattingToolbar';
import { useKeyboardOffset } from '../../hooks/useKeyboardOffset';
import { ChordKeypad, KEYPAD_HEIGHT } from '../ChordKeypad';
import { AbcKeypad, ABC_KEYPAD_HEIGHT } from '../AbcKeypad';
import { preloadAbcjs } from '../../lib/abcAudio';
import type { CaretAnchor } from '../../lib/caretAnchor';
import { LinkPickerModal } from '../LinkPickerModal';
import { MarkdownCheatsheet } from '../MarkdownCheatsheet';
import { LinksFooter } from './LinksFooter';
import { loadZettel } from '../../lib/bodySync';
import { useAgentActivityStore } from '../../store/useAgentActivityStore';

export type SaveStatus = 'idle' | 'saving' | 'saved' | 'offline' | 'error';

export interface InplaceEditorHandle {
  /** Salva na hora o que estiver pendente (corpo, tags e título). */
  flush: () => Promise<void>;
  focusTitle: () => void;
  /** Título, corpo e tags vazios agora (estado do editor, não do índice). */
  isEmpty: () => boolean;
  /** Há algo ainda não gravado (autosave agendado, anexo pendente ou estado ≠ último save). */
  isDirty: () => boolean;
  /** O zettel tem exatamente o conteúdo do último save deste editor (foi o nosso save). */
  matchesSaved: (z: Pick<Zettel, 'title' | 'body' | 'tags'>) => boolean;
}

const sameTags = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((t, i) => t === b[i]);

const AUTOSAVE_MS = 1000;
const TOOLBAR_KEY = 'zettel_mobile_toolbar';

/** Barra do celular: compacta por padrão; a escolha é por dispositivo. */
function loadCompact(): boolean {
  try {
    return localStorage.getItem(TOOLBAR_KEY) !== 'full';
  } catch {
    return true;
  }
}

/**
 * Editor da galáxia, compartilhado entre o card (desktop) e a tela cheia
 * (mobile). Autosave do corpo/tags com debounce; o título é aplicado só no
 * blur/Enter, porque renomear reescreve os `[[links]]` da base inteira.
 */
export const InplaceEditor = forwardRef<
  InplaceEditorHandle,
  {
    zettel: Zettel;
    variant: 'card' | 'mobile';
    autoFocusTitle?: boolean;
    onStatus: (s: SaveStatus) => void;
    onCreateLink: (title: string, type?: LinkType) => void | Promise<void>;
    /** Chip do rodapé de links: navega até o zettel (o editor grava antes). */
    onNavigateLink?: (id: string) => void;
    /** Anexos aguardando (para o cabeçalho do editor em tela cheia). */
    onPending?: (n: number) => void;
    /** ZK//OS: cursor no trecho clicado na leitura (sem isto, no início). */
    initialCaret?: CaretAnchor | null;
    /** ZK//OS: blocos pesados renderizados no editor, com lápis. */
    renderedBlocks?: boolean;
    /** Clique num `[[link]]` do corpo (título do alvo). `false` = não existe, nada abriu. */
    onOpenWikiLink?: (title: string) => boolean;
    /** Foca o corpo ao montar (padrão). O Foco "folha de papel" monta sem roubar o foco. */
    autoFocus?: boolean;
    /** Chamado uma vez, quando o TipTap existe (para trocar o placeholder sem salto). */
    onReady?: () => void;
    /** Sobe quando chega versão externa com alteração local pendente: liga o aviso de conflito. */
    conflictTick?: number;
  }
>(function InplaceEditor({ zettel, variant, autoFocusTitle, onStatus, onCreateLink, onNavigateLink, onPending, initialCaret, renderedBlocks, onOpenWikiLink, autoFocus = true, onReady, conflictTick = 0 }, ref) {
  const updateZettel = useZettelStore((s) => s.updateZettel);
  const zettels = useZettelStore((s) => s.zettels);
  const allTags = useMemo(() => [...new Set(zettels.flatMap((z) => z.tags))].sort(), [zettels]);

  const [title, setTitle] = useState(zettel.title);
  const [body, setBody] = useState(zettel.body);
  const [tags, setTags] = useState<string[]>(zettel.tags);
  const [pendingImages, setPendingImages] = useState(0);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [linkPickerOpen, setLinkPickerOpen] = useState(false);
  const [cheatsheetOpen, setCheatsheetOpen] = useState(false);
  const [fontSize, setFontSize] = useState(16);
  const [chordKeypadOpen, setChordKeypadOpen] = useState(false);
  const [abcKeypadOpen, setAbcKeypadOpen] = useState(false);
  const [compactBar, setCompactBar] = useState(loadCompact);
  const tagsRef = useRef<HTMLDivElement>(null);
  // Pré-visualização (só celular): o TipTap fica montado e escondido, para não
  // perder o desfazer nem o editorRef; `body` segue sendo a fonte do autosave.

  const editorRef = useRef<TipTapEditorHandle>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  // O que já está salvo — o autosave compara contra isto.
  const savedRef = useRef({ title: zettel.title, body: zettel.body, tags: zettel.tags });
  const latestRef = useRef({ title, body, tags });
  latestRef.current = { title, body, tags };
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const savingRef = useRef<Promise<void> | null>(null);
  const pendingImagesRef = useRef(0);
  pendingImagesRef.current = pendingImages;
  const { toolbarRef, offset: keyboardOffset, recompute: recomputeKeyboardOffset } = useKeyboardOffset();
  // Teclado de cifras: só dentro de um bloco ```chords, como nas antigas
  // páginas de edição.
  const editorState = useEditorState({
    editor,
    selector: (ctx) => ({
      inChordsBlock: ctx.editor ? ctx.editor.isActive('codeBlock', { language: 'chords' }) : false,
      inAbcBlock: ctx.editor ? ctx.editor.isActive('codeBlock', { language: 'abc' }) : false,
    }),
  });

  const report = useCallback(
    (ok: boolean) => onStatus(!ok ? 'error' : navigator.onLine ? 'saved' : 'offline'),
    [onStatus],
  );

  /** Corpo e tags. Espera os anexos (o corpo não pode citar bytes que o servidor não tem). */
  const saveContent = useCallback(async () => {
    if (pendingImagesRef.current > 0) return;
    const { title: cur, body: b, tags: t } = latestRef.current;
    const saved = savedRef.current;
    // Título vazio com corpo: deriva da 1ª linha. Digitado nunca é sobrescrito.
    const derived = cur.trim() === '' && b.trim() !== '' ? firstLine(b) : '';
    const needsTitle = derived !== '' && derived !== saved.title;
    if (!needsTitle && b === saved.body && JSON.stringify(t) === JSON.stringify(saved.tags)) return;
    onStatus('saving');
    try {
      await updateZettel(zettel.id, needsTitle ? { body: b, tags: t, title: derived } : { body: b, tags: t });
      savedRef.current = { ...savedRef.current, body: b, tags: t, ...(needsTitle ? { title: derived } : {}) };
      if (needsTitle) setTitle((now) => (now.trim() === '' ? derived : now));
      report(true);
    } catch {
      report(false);
    }
  }, [onStatus, report, updateZettel, zettel.id]);

  const saveTitle = useCallback(async () => {
    const t = latestRef.current.title.trim();
    if (t === savedRef.current.title) return;
    onStatus('saving');
    try {
      await updateZettel(zettel.id, { title: t });
      savedRef.current = { ...savedRef.current, title: t };
      report(true);
    } catch {
      report(false);
    }
  }, [onStatus, report, updateZettel, zettel.id]);

  const schedule = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      savingRef.current = saveContent();
    }, AUTOSAVE_MS);
  }, [saveContent]);

  // Anexos terminaram: o save que esperava por eles sai agora.
  useEffect(() => {
    if (pendingImages === 0) schedule();
  }, [pendingImages, schedule]);
  useEffect(() => {
    onPending?.(pendingImages);
  }, [pendingImages, onPending]);

  useImperativeHandle(
    ref,
    () => ({
      flush: async () => {
        if (timerRef.current) clearTimeout(timerRef.current);
        timerRef.current = null;
        await savingRef.current;
        await saveContent();
        await saveTitle();
      },
      focusTitle: () => titleRef.current?.focus(),
      isEmpty: () => {
        const { title: t, body: b, tags: tg } = latestRef.current;
        return t.trim() === '' && b.trim() === '' && tg.length === 0;
      },
      isDirty: () => {
        const cur = latestRef.current;
        const saved = savedRef.current;
        return (
          timerRef.current !== null ||
          pendingImagesRef.current > 0 ||
          cur.body !== saved.body ||
          cur.title.trim() !== saved.title ||
          !sameTags(cur.tags, saved.tags)
        );
      },
      matchesSaved: (z) => {
        const saved = savedRef.current;
        return z.body === saved.body && z.title === saved.title && sameTags(z.tags, saved.tags);
      },
    }),
    [saveContent, saveTitle],
  );

  useEffect(() => {
    if (autoFocusTitle) titleRef.current?.focus();
    else if (autoFocus && !initialCaret) editorRef.current?.focus({ scrollIntoView: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Tempo real: o agente alterou este zettel enquanto ele está aberto. Sem
  // mudanças locais, recarrega em silêncio (senão a próxima digitação gravaria
  // por cima da versão do agente); com mudanças, pergunta.
  const agentTouchedAt = useAgentActivityStore((s) => s.touched[zettel.id] ?? 0);
  const seenAgentRef = useRef(agentTouchedAt);
  const [agentConflict, setAgentConflict] = useState(false);

  const reloadFromStore = useCallback(async () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
    await savingRef.current;
    const { zettel: fresh, stale } = await loadZettel(zettel.id);
    if (!fresh || stale) return;
    savedRef.current = { title: fresh.title, body: fresh.body, tags: fresh.tags };
    setTitle(fresh.title);
    setBody(fresh.body);
    setTags(fresh.tags);
  }, [zettel.id]);

  useEffect(() => {
    if (agentTouchedAt <= seenAgentRef.current) return;
    seenAgentRef.current = agentTouchedAt;
    const cur = latestRef.current;
    const saved = savedRef.current;
    const dirty =
      timerRef.current !== null ||
      pendingImagesRef.current > 0 ||
      cur.body !== saved.body ||
      cur.title.trim() !== saved.title ||
      !sameTags(cur.tags, saved.tags);
    if (dirty) setAgentConflict(true);
    else void reloadFromStore();
  }, [agentTouchedAt, reloadFromStore]);

  const seenConflictRef = useRef(conflictTick);
  useEffect(() => {
    if (conflictTick <= seenConflictRef.current) return;
    seenConflictRef.current = conflictTick;
    setAgentConflict(true);
  }, [conflictTick]);

  const readyDoneRef = useRef(false);
  useEffect(() => {
    if (!editor || readyDoneRef.current) return;
    readyDoneRef.current = true;
    onReady?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor]);

  // Duplo clique na leitura: cursor no trecho clicado, uma única vez, assim que
  // o TipTap existe (o título tem precedência).
  const caretDoneRef = useRef(false);
  useEffect(() => {
    if (!editor || !initialCaret || autoFocusTitle || caretDoneRef.current) return;
    caretDoneRef.current = true;
    editorRef.current?.focusAt(initialCaret);
  }, [editor, initialCaret, autoFocusTitle]);

  // Chip do rodapé: grava o que está pendente antes de sair do zettel.
  const flushAndNavigate = useCallback(
    (id: string) => {
      void (async () => {
        if (timerRef.current) clearTimeout(timerRef.current);
        timerRef.current = null;
        await savingRef.current;
        await saveContent();
        await saveTitle();
        onNavigateLink?.(id);
      })();
    },
    [onNavigateLink, saveContent, saveTitle],
  );

  const mark = (cmd: 'bold' | 'italic' | 'strike' | 'code') => {
    if (!editor) return;
    const chain = editor.chain().focus();
    if (cmd === 'bold') chain.toggleBold().run();
    else if (cmd === 'italic') chain.toggleItalic().run();
    else if (cmd === 'strike') chain.toggleStrike().run();
    else chain.toggleCode().run();
  };

  const isMobile = variant === 'mobile';
  const showChordKeypad = isMobile && chordKeypadOpen && (editorState?.inChordsBlock ?? false);
  const showAbcKeypad = isMobile && abcKeypadOpen && (editorState?.inAbcBlock ?? false);
  const bottomBarHeight = showChordKeypad ? KEYPAD_HEIGHT : showAbcKeypad ? ABC_KEYPAD_HEIGHT : TOOLBAR_HEIGHT;
  const btn = 'rounded-md px-2 py-1 text-xs text-[#c9cfdb] hover:bg-white/5';

  return (
    <div className="dark flex h-full min-h-0 flex-col">
      <div data-zettel-head className={isMobile ? 'px-5 pt-4' : 'px-6 pt-5'}>
        <input
          ref={titleRef}
          data-zettel-title
          spellCheck
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={() => void saveTitle()}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              void saveTitle();
              editorRef.current?.focus();
            }
          }}
          placeholder="Título"
          className="w-full bg-transparent font-newsreader text-[22px] font-medium leading-snug text-[#f5f3ff] outline-none placeholder:text-[#6f7787]"
        />
      </div>

      {agentConflict && (
        <div
          role="alert"
          data-no-pan
          className={`mt-2 flex flex-wrap items-center gap-2 rounded-md border border-brand/50 bg-brand/10 px-3 py-2 text-xs text-[#f5f3ff] ${isMobile ? 'mx-5' : 'mx-6'}`}
        >
          <span className="mr-auto">O agente alterou este zettel; suas mudanças locais ainda não foram salvas.</span>
          <button
            type="button"
            className="rounded border border-white/20 px-2 py-1 hover:bg-white/10"
            onClick={() => {
              setAgentConflict(false);
              void reloadFromStore();
            }}
          >
            Ver versão do agente
          </button>
          <button
            type="button"
            className="rounded border border-white/20 px-2 py-1 hover:bg-white/10"
            onClick={() => {
              // A próxima gravação vence (LWW): grava já o que está na tela.
              setAgentConflict(false);
              schedule();
            }}
          >
            Manter a minha
          </button>
        </div>
      )}

      <div
        data-card-scroll
        className={`min-h-0 flex-1 overflow-y-auto overscroll-contain ${isMobile ? 'px-5 pb-4' : 'px-6 pb-3'}`}
      >
        <div
          data-card-body
          onKeyDownCapture={(e) => {
            // Shift+Tab no início do corpo (fora de lista) volta ao título.
            if (e.key !== 'Tab' || !e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || !editor) return;
            const sel = editor.state.selection;
            if (!sel.empty || sel.from > 1 || editor.isActive('listItem') || editor.isActive('taskItem')) return;
            e.preventDefault();
            titleRef.current?.focus();
          }}
        >
          <DrawingEditHost>
            <TipTapEditor
              ref={editorRef}
              value={body}
              onChange={(v) => {
                setBody(v);
                schedule();
              }}
              placeholder="Escreva…"
              spellCheck
              fontSize={isMobile ? fontSize : 15}
              zettels={zettels}
              onEditorReady={setEditor}
              onPendingImagesChange={setPendingImages}
              onCreateLink={onCreateLink}
              renderedBlocks={renderedBlocks}
              onWikiLinkOpen={onOpenWikiLink}
            />
          </DrawingEditHost>
        </div>
        {/* Tags no fim do zettel: são metadado, não disputam espaço com o título. */}
        <div ref={tagsRef} className="pb-2" data-no-pan>
          <TagInput
            tags={tags}
            onChange={(t) => {
              setTags(t);
              schedule();
            }}
            suggestions={allTags}
            dropUp
          />
        </div>
        {/* Celular: o rodapé rola com o conteúdo e termina acima da barra fixa. */}
        {isMobile && onNavigateLink && <LinksFooter id={zettel.id} onNavigate={flushAndNavigate} compact touch className="-mx-5" />}
        {isMobile && <div style={{ height: `calc(${bottomBarHeight + keyboardOffset}px + env(safe-area-inset-bottom))` }} />}
      </div>
      {!isMobile && onNavigateLink && <LinksFooter id={zettel.id} onNavigate={flushAndNavigate} compact className="shrink-0" />}

      {!isMobile && (
        <div className="flex shrink-0 items-center gap-1 border-t border-white/10 px-4 py-1.5" data-no-pan>
          <button type="button" className={`${btn} font-bold`} onMouseDown={(e) => e.preventDefault()} onClick={() => mark('bold')}>B</button>
          <button type="button" className={`${btn} italic`} onMouseDown={(e) => e.preventDefault()} onClick={() => mark('italic')}>I</button>
          <button type="button" className={`${btn} line-through`} onMouseDown={(e) => e.preventDefault()} onClick={() => mark('strike')}>S</button>
          <button type="button" className={`${btn} font-mono`} onMouseDown={(e) => e.preventDefault()} onClick={() => mark('code')}>&lt;/&gt;</button>
          <button
            type="button"
            className={btn}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => editor?.chain().focus().insertContent('[[').run()}
          >
            [[ ]]
          </button>
          {pendingImages > 0 && (
            <span className="ml-auto text-[11px] text-[#8b93a3]">
              Aguardando {pendingImages} anexo{pendingImages > 1 ? 's' : ''}…
            </span>
          )}
        </div>
      )}

      {isMobile && showChordKeypad && (
        <ChordKeypad
          editor={editor}
          active={showChordKeypad}
          onRequestClose={() => setChordKeypadOpen(false)}
          keyboardOffset={keyboardOffset}
          onRecomputeOffset={recomputeKeyboardOffset}
        />
      )}
      {isMobile && showAbcKeypad && (
        <AbcKeypad
          editor={editor}
          active={showAbcKeypad}
          onRequestClose={() => setAbcKeypadOpen(false)}
          keyboardOffset={keyboardOffset}
          onRecomputeOffset={recomputeKeyboardOffset}
        />
      )}
      {isMobile && !showChordKeypad && !showAbcKeypad && (
        <MobileFormattingToolbar
          editor={editor}
          onInsertLink={() => setLinkPickerOpen(true)}
          onInsertImage={() => editorRef.current?.pickImages()}
          onInsertCamera={() => editorRef.current?.pickCamera()}
          onInsertDrawing={() => editorRef.current?.insertDrawing()}
          onOpenCheatsheet={() => setCheatsheetOpen(true)}
          fontSize={fontSize}
          onFontSizeChange={setFontSize}
          toolbarRef={toolbarRef}
          chordKeypadOpen={chordKeypadOpen}
          onToggleChordKeypad={() => setChordKeypadOpen((v) => !v)}
          abcKeypadOpen={abcKeypadOpen}
          onToggleAbcKeypad={() => {
            void preloadAbcjs();
            setAbcKeypadOpen((v) => !v);
          }}
          compact={compactBar}
          onToggleCompact={() => {
            const next = !compactBar;
            setCompactBar(next);
            try {
              localStorage.setItem(TOOLBAR_KEY, next ? 'compact' : 'full');
            } catch {
              /* sem armazenamento: vale só nesta sessão */
            }
          }}
          onFocusTags={() => {
            const el = tagsRef.current;
            el?.scrollIntoView({ block: 'center' });
            el?.querySelector('input')?.focus();
          }}
          hasHeadings={false}
          tocOpen={false}
          onToggleToc={() => {}}
        />
      )}

      <LinkPickerModal
        open={linkPickerOpen}
        zettels={zettels}
        onSelect={(z, type) => {
          const text = formatLink(z.title, type);
          if (text) editor?.chain().focus().insertContent(text).run();
          setLinkPickerOpen(false);
        }}
        onClose={() => setLinkPickerOpen(false)}
      />
      <MarkdownCheatsheet open={cheatsheetOpen} onClose={() => setCheatsheetOpen(false)} />
    </div>
  );
});
