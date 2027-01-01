'use client';

import {
  createContext,
  forwardRef,
  useEffect,
  useImperativeHandle,
  useMemo,
  useContext,
  useRef,
  useState,
} from 'react';
import ReactDOM from 'react-dom';
import { useEditor, EditorContent, type Editor, ReactNodeViewRenderer, NodeViewWrapper, NodeViewContent } from '@tiptap/react';
import { BubbleMenu } from '@tiptap/react/menus';
import { Extension } from '@tiptap/core';
import { ListEnter } from '../lib/listEnter';
import { TaskBackspace } from '../lib/taskBackspace';
import StarterKit from '@tiptap/starter-kit';
import CodeBlockExtension from '@tiptap/extension-code-block';
import Placeholder from '@tiptap/extension-placeholder';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import { Table } from '@tiptap/extension-table';
import { TableRow } from '@tiptap/extension-table-row';
import { TableHeader } from '@tiptap/extension-table-header';
import { TableCell } from '@tiptap/extension-table-cell';
import Image from '@tiptap/extension-image';
import Paragraph from '@tiptap/extension-paragraph';
import { Markdown } from 'tiptap-markdown';
import Suggestion, {
  type SuggestionKeyDownProps,
  type SuggestionProps,
} from '@tiptap/suggestion';
import { PluginKey } from '@tiptap/pm/state';
import type { Node as PMNode, Slice } from '@tiptap/pm/model';
import { generateId, isLinkClosedAhead, splitLinkTarget, type LinkType, type ZettelMeta as Zettel } from '@zettelkasten/core';
import { PlantUmlBlock } from './PlantUmlBlock';
import { MermaidBlock } from './MermaidBlock';
import { useDiagramLayout } from '../lib/diagramLayout';
import { isImageFile, ImageCompressError, type CompressionMode } from '../lib/imageCompress';
import { PhotoCropModal } from './PhotoCropModal';
import { importImage, ImageUploadError } from '../lib/imageSync';
import { ZK_IMG_PREFIX } from './ZettelImage';
import { DrawingBlock, DrawingEditContext, ZK_DRAW_PREFIX } from './DrawingBlock';
import { ZettelImage } from './ZettelImage';
import { Chords } from './Chords';
import { AbcNotation } from './AbcNotation';
import { placeCaret, type CaretAnchor } from '../lib/caretAnchor';
import { isReference } from '../lib/references';
import { WikiLinkEditPanel } from './WikiLinkEditPanel';
import { type WikiLinkEdit, createWikiLinkDecorations, createCodeHighlight, createChordDecorations, createListTreeDecorations } from '../lib/editorDecorations';
import { transposeLine } from '../lib/chordSyntax';
import { useDrawingEditHost } from '../hooks/useDrawingEditHost';
import { drawingStore, emptyDrawingRecord, subscribeDrawingsBusy, getDrawingsBusy } from '../lib/drawingSync';

// ── Types ─────────────────────────────────────────────────────────────────────

const CODE_INDENT = '  ';

// Tab / Shift-Tab inside a code block (diagram fences included). Returns
// false outside a code block so the caller can fall through to list handling.
// Edits run from the last line to the first so earlier offsets stay valid.
function shiftCodeBlockIndent(editor: Editor, outdent: boolean): boolean {
  const { state } = editor;
  const { $from, $to, from, to, empty } = state.selection;
  if ($from.parent.type.name !== 'codeBlock' || !$from.sameParent($to)) return false;

  if (empty && !outdent) {
    editor.view.dispatch(state.tr.insertText(CODE_INDENT, from, to));
    return true;
  }

  const start = $from.start();
  const text = $from.parent.textContent;
  const a = from - start;
  const b = empty ? a : Math.max(a, to - start - 1);
  const lineStarts: number[] = [];
  let ls = 0;
  for (;;) {
    const nl = text.indexOf('\n', ls);
    const le = nl === -1 ? text.length : nl;
    if (ls <= b && le >= a) lineStarts.push(ls);
    if (nl === -1 || nl >= b) break;
    ls = nl + 1;
  }

  const tr = state.tr;
  for (const s of lineStarts.reverse()) {
    if (!outdent) {
      tr.insertText(CODE_INDENT, start + s);
      continue;
    }
    let n = 0;
    while (n < CODE_INDENT.length && text[s + n] === ' ') n++;
    if (n > 0) tr.delete(start + s, start + s + n);
  }
  if (tr.docChanged) editor.view.dispatch(tr);
  return true;
}

// When the doc's first node is a non-paragraph leaf textblock (e.g. a
// codeBlock inserted via /diagrama as the very first thing in a body),
// there is no ProseMirror position "before" it — clicking above it or
// pressing ArrowUp from inside it both resolve to pos 1 (its own
// start). These give the user an escape hatch to add a line above it,
// shared by the ArrowUp keyboard shortcut and the mobile toolbar button.
export function canEscapeLeadingBlock(editor: Editor | null): boolean {
  if (!editor) return false;
  const { selection, doc } = editor.state;
  if (!selection.empty) return false;
  const { $from } = selection;
  if ($from.pos !== 1 || $from.depth !== 1) return false;
  const firstNode = doc.firstChild;
  return !!firstNode && firstNode.type.name !== 'paragraph';
}

export function escapeLeadingBlock(editor: Editor): boolean {
  return editor.chain().insertContentAt(0, { type: 'paragraph' }).setTextSelection(1).run();
}

export interface TipTapEditorHandle {
  /**
   * Sem argumento, foca no início do documento — é o que o Enter no título
   * espera. Com `opts`, mantém a seleção onde está e repassa as opções ao
   * comando, para focar sem arrastar a rolagem junto.
   */
  focus: (opts?: { scrollIntoView?: boolean }) => void;
  focusEnd: () => void;
  /** Cursor no trecho que o usuário clicou na leitura (ver `lib/caretAnchor.ts`). */
  focusAt: (anchor: CaretAnchor | null | undefined) => void;
  insertCodeBlock: (language: string, template?: string) => void;
  /** Abre o seletor de arquivos de imagem (usado pela toolbar mobile). */
  pickImages: () => void;
  /** Abre a câmera, passa pelo recorte e insere a foto (toolbar mobile). */
  pickCamera: () => void;
  /** Insere uma referência a um desenho novo no cursor e abre o editor de desenho (toolbar mobile). */
  insertDrawing: () => void;
}

interface Props {
  value: string;
  onChange: (val: string) => void;
  placeholder?: string;
  className?: string;
  spellCheck?: boolean;
  fontSize?: number;
  zettels?: Zettel[];
  onEditorReady?: (editor: Editor) => void;
  /** Quantas imagens estão comprimindo ou com upload em voo. Usado para travar o Salvar. */
  onPendingImagesChange?: (count: number) => void;
  /**
   * Galáxia: oferece "Criar «X» ao lado deste zettel" no autocomplete de `[[`
   * quando o título não existe. Sem a prop (páginas antigas), nada muda.
   */
  onCreateLink?: (title: string, type?: LinkType) => void | Promise<void>;
  /** ZK//OS: diagramas, cifras, partituras, imagens e desenhos renderizados no editor. */
  renderedBlocks?: boolean;
  /** Clique num `[[link]]` do editor: recebe o título do alvo; `false` se ele não existe. */
  onWikiLinkOpen?: (title: string) => boolean;
}

/** Item sintético do autocomplete de `[[` que cria o zettel citado. */
const CREATE_LINK_ID = '__create_link__';
/** O mesmo para `[[@`: o zettel criado nasce do tipo Referência. */
const CREATE_REF_ID = '__create_ref__';

function createLinkItem(title: string, id: string): Zettel {
  return { id, title, tags: [], createdAt: 0, updatedAt: 0, bodyLen: 0, bodyAt: null };
}

interface WikiPopupState {
  items: Zettel[];
  command: (zettel: Zettel) => void;
  clientRect: (() => DOMRect | null) | null | undefined;
  themed?: boolean;
}

interface SlashCommand {
  id: string;
  label: string;
  description: string;
  icon: string;
}

const SLASH_COMMANDS: SlashCommand[] = [
  { id: 'diagrama', label: 'Diagrama', description: 'Bloco PlantUML', icon: '◈' },
  { id: 'mermaid', label: 'Mermaid', description: 'Diagrama Mermaid', icon: '◇' },
  { id: 'cifra', label: 'Cifra', description: 'Bloco de cifra musical', icon: '♪' },
  { id: 'partitura', label: 'Partitura', description: 'Bloco ABC notation', icon: '♩' },
  { id: 'link', label: 'Link', description: 'Wiki link [[...]]', icon: '⟦⟧' },
  { id: 'tabela', label: 'Tabela', description: 'Insere tabela vazia', icon: '⊞' },
  { id: 'codigo', label: 'Código', description: 'Bloco de código genérico', icon: '{}' },
  { id: 'imagem', label: 'Imagem', description: 'Importa imagem do dispositivo', icon: '🖼' },
  { id: 'desenho', label: 'Desenho', description: 'Desenha ou escreve à mão', icon: '✏️' },
];

interface SlashPopupState {
  items: SlashCommand[];
  command: (cmd: SlashCommand) => void;
  clientRect: (() => DOMRect | null) | null | undefined;
  themed?: boolean;
}

// ── WikiLinkPopup ─────────────────────────────────────────────────────────────

interface WikiPopupHandle {
  onKeyDown: (props: SuggestionKeyDownProps) => boolean;
}

const WikiLinkPopup = forwardRef<WikiPopupHandle, WikiPopupState>(
  function WikiLinkPopup({ items, command, clientRect, themed }, ref) {
    const [activeIndex, setActiveIndex] = useState(0);
    const activeIndexRef = useRef(0);

    useEffect(() => { setActiveIndex(0); }, [items]);
    useEffect(() => { activeIndexRef.current = activeIndex; }, [activeIndex]);

    useImperativeHandle(ref, () => ({
      onKeyDown({ event }) {
        const len = items.length;
        if (event.key === 'ArrowDown') {
          setActiveIndex((i) => Math.min(i + 1, len - 1));
          return true;
        }
        if (event.key === 'ArrowUp') {
          setActiveIndex((i) => Math.max(i - 1, 0));
          return true;
        }
        if (event.key === 'Enter' || event.key === 'Tab') {
          const item = items[activeIndexRef.current];
          if (item) { command(item); return true; }
        }
        if (event.key === 'Escape') return true;
        return false;
      },
    }), [items, command]);

    const rect = clientRect?.();
    if (!rect || items.length === 0) return null;

    return ReactDOM.createPortal(
      <div
        style={{ position: 'fixed', top: rect.bottom + 4, left: rect.left, zIndex: 9999 }}
        className={
          themed
            ? 'zk-popup min-w-[220px] max-h-64 overflow-y-auto'
            : 'min-w-[220px] max-h-64 overflow-y-auto rounded-xl border border-zinc-200 bg-white shadow-lg dark:border-zinc-700 dark:bg-zinc-900'
        }
      >
        {items.map((zettel, i) => (
          <button
            key={zettel.id}
            onClick={() => command(zettel)}
            className={
              themed
                ? `zk-popup-item w-full truncate text-left${i === activeIndex ? ' zk-popup-item-active' : ''}`
                : `w-full px-3 py-2 text-left text-sm truncate transition-colors ${
                    i === activeIndex
                      ? 'bg-brand/10 text-brand'
                      : 'text-zinc-700 hover:bg-zinc-50 dark:text-zinc-300 dark:hover:bg-zinc-800'
                  }`
            }
          >
            {zettel.id === CREATE_LINK_ID ? (
              <span>
                Criar «<span className="font-medium">{zettel.title}</span>» ao lado deste zettel
              </span>
            ) : zettel.id === CREATE_REF_ID ? (
              <span>
                Criar referência «<span className="font-medium">{zettel.title}</span>»
              </span>
            ) : (
              zettel.title
            )}
          </button>
        ))}
      </div>,
      document.body,
    );
  },
);

// ── SlashCommandPopup ─────────────────────────────────────────────────────────

interface SlashPopupHandle {
  onKeyDown: (props: SuggestionKeyDownProps) => boolean;
}

const SlashCommandPopup = forwardRef<SlashPopupHandle, SlashPopupState>(
  function SlashCommandPopup({ items, command, clientRect, themed }, ref) {
    const [activeIndex, setActiveIndex] = useState(0);
    const activeIndexRef = useRef(0);

    useEffect(() => { setActiveIndex(0); }, [items]);
    useEffect(() => { activeIndexRef.current = activeIndex; }, [activeIndex]);

    useImperativeHandle(ref, () => ({
      onKeyDown({ event }) {
        const len = items.length;
        if (event.key === 'ArrowDown') {
          setActiveIndex((i) => Math.min(i + 1, len - 1));
          return true;
        }
        if (event.key === 'ArrowUp') {
          setActiveIndex((i) => Math.max(i - 1, 0));
          return true;
        }
        if (event.key === 'Enter' || event.key === 'Tab') {
          const item = items[activeIndexRef.current];
          if (item) { command(item); return true; }
        }
        if (event.key === 'Escape') return true;
        return false;
      },
    }), [items, command]);

    const rect = clientRect?.();
    if (!rect || items.length === 0) return null;

    return ReactDOM.createPortal(
      <div
        style={{ position: 'fixed', top: rect.bottom + 4, left: rect.left, zIndex: 9999 }}
        className={
          themed
            ? 'zk-popup min-w-[220px]'
            : 'min-w-[220px] rounded-xl border border-zinc-200 bg-white shadow-lg dark:border-zinc-700 dark:bg-zinc-900'
        }
      >
        {items.map((cmd, i) => (
          <button
            key={cmd.id}
            onClick={() => command(cmd)}
            className={
              themed
                ? `zk-popup-item flex w-full items-center gap-3 text-left${i === activeIndex ? ' zk-popup-item-active' : ''}`
                : `w-full flex items-center gap-3 px-3 py-2 text-left text-sm transition-colors ${
                    i === activeIndex
                      ? 'bg-brand/10 text-brand'
                      : 'text-zinc-700 hover:bg-zinc-50 dark:text-zinc-300 dark:hover:bg-zinc-800'
                  }`
            }
          >
            <span className="text-base w-5 text-center shrink-0">{cmd.icon}</span>
            <span className="flex flex-col">
              <span className={themed ? undefined : 'font-medium'}>{cmd.label}</span>
              <span className={themed ? 'zk-popup-desc' : 'text-xs text-zinc-400'}>{cmd.description}</span>
            </span>
          </button>
        ))}
      </div>,
      document.body,
    );
  },
);

// ProseMirror serializes bare URLs as <url> (CommonMark autolink); strip the angle brackets
function normalizeAutolinks(md: string): string {
  return md.replace(/<(https?:\/\/[^>\s]+)>/g, '$1');
}

// prosemirror-markdown escapa ` * \ ~ [ ] _ em todo texto de parágrafo (esc(), to_markdown).
// Aqui desfazemos só os quatro que o servidor (syncLinks) e o LinkParser leem cru — `\[\[x\]\]`
// quebraria o wiki link salvo. Todo o resto (`\-`, `&lt;`…) o MarkdownRenderer resolve sozinho
// (decodeText em lib/markdownInline.ts), não precisa de remendo aqui. Fora do conjunto de propósito:
// ` (desescapar crase solta abriria um code span onde o usuário queria crase literal),
// _ (o esc() já pula _ intra-palavra e o renderer não trata _ como ênfase) e \\ (é o
// mecanismo do escape, não o sintoma). Substitui três normalizadores pontuais anteriores —
// \[\[wiki\]\], \[label\](url) e \* — que eram casos particulares desta mesma regra.
const ESCAPED_MARKER_RE = /\\([[\]*~])/g;

// Dentro de code fence e code span o serializador não escapa nada, então um backslash ali
// foi escrito pelo usuário: `/\[x\]/` num bloco js é um regex, e reescrevê-lo para `/[x]/`
// mudaria o código sem quebrar nada na hora. Por isso a varredura pula esses contextos.
function unescapeInlineMarkers(md: string): string {
  let inFence = false;
  return md
    .split('\n')
    .map((line) => {
      // ^\s* cobre fence indentado como conteúdo de item de lista
      if (/^\s*(```|~~~)/.test(line)) {
        inFence = !inFence;
        return line;
      }
      if (inFence) return line;
      return unescapeOutsideCodeSpans(line);
    })
    .join('\n');
}

// Percorre a linha alternando entre texto e code spans delimitados por crases. Uma crase
// sem par fecha a linha como código: na dúvida, não mexe.
function unescapeOutsideCodeSpans(line: string): string {
  let out = '';
  let i = 0;
  while (i < line.length) {
    const tick = line.indexOf('`', i);
    if (tick === -1) {
      out += line.slice(i).replace(ESCAPED_MARKER_RE, '$1');
      break;
    }
    out += line.slice(i, tick).replace(ESCAPED_MARKER_RE, '$1');

    let runLen = 0;
    while (line[tick + runLen] === '`') runLen++;
    const fence = '`'.repeat(runLen);
    const close = line.indexOf(fence, tick + runLen);
    if (close === -1) {
      out += line.slice(tick);
      break;
    }
    out += line.slice(tick, close + runLen);
    i = close + runLen;
  }
  return out;
}

// inverse of unescapeInlineMarkers on the way in: escapes real [label](url) before it reaches
// markdown-it, so the parser treats it as inert text instead of emitting <a> (the schema has no
// link mark to receive it — see TipTapEditor design doc for fix-tiptap-link-url-loss). Skips
// [[wiki links]] and ![alt](src): the schema DOES have an image node, so escaping images would
// turn them into inert text and they would stop rendering.
function escapeMarkdownLinksForParse(md: string): string {
  return md.replace(/(?<![[!])\[([^[\]\n]+)\]\(([^)\n]+?)\)(?!\])/g, '\\[$1\\]($2)');
}

// Único ponto de saída do editor para markdown. Os dois call sites (onUpdate e o useEffect de
// sync externo) precisam produzir exatamente a mesma string: o useEffect compara o serializado
// com `value` para decidir se dá setContent, e qualquer divergência entre as duas cadeias vira
// loop de re-set ou mudança perdida.
function serializeToMarkdown(editor: Editor): string {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const raw = (editor.storage as any).markdown.getMarkdown() as string;
  return unescapeInlineMarkers(normalizeAutolinks(raw));
}

// ── Code block clipboard ──────────────────────────────────────────────────────

// tiptap-markdown's transformCopiedText replaces the clipboard's text/plain with
// the Markdown serialization of the copied slice — which wraps a codeBlock in
// ``` fences. ProseMirror pastes text/plain verbatim when the target is a code
// context, so copying a line inside a ```plantuml block and pasting it back into
// the same block injected the fences. These two helpers keep code slices raw.
function isCodeOnlySlice(slice: Slice): boolean {
  if (slice.content.childCount === 0) return false;
  let codeOnly = true;
  slice.content.forEach((node) => {
    if (node.type.name !== 'codeBlock') codeOnly = false;
  });
  return codeOnly;
}

// Same trap for tables: a slice taken from inside a cell is a headerless table, which
// tiptap-markdown cannot serialize with html: false — it writes the literal "[table]".
// Slices that touch a table are copied as plain text instead (cells by tab, rows by newline).
function sliceHasTable(slice: Slice): boolean {
  let found = false;
  slice.content.descendants((node) => {
    if (node.type.name === 'table') found = true;
    return !found;
  });
  return found;
}

function tableToText(table: PMNode): string {
  const rows: string[] = [];
  table.forEach((row) => {
    const cells: string[] = [];
    row.forEach((cell) => cells.push(cell.textBetween(0, cell.content.size, ' ')));
    rows.push(cells.join('\t'));
  });
  return rows.join('\n');
}

function tableSliceToText(slice: Slice): string {
  const parts: string[] = [];
  slice.content.forEach((node) => {
    parts.push(
      node.type.name === 'table' ? tableToText(node) : node.textBetween(0, node.content.size, '\n'),
    );
  });
  return parts.join('\n');
}

const FENCE_OPEN_RE = /^```[\w-]*\s*$/;
const FENCE_CLOSE_RE = /^```\s*$/;

// Strips the fences only when they delimit the whole payload — text carrying
// fences in the middle is a Markdown excerpt where they are real content.
function stripSingleFence(text: string): string {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  if (lines.length < 2) return text;
  if (!FENCE_OPEN_RE.test(lines[0]) || !FENCE_CLOSE_RE.test(lines[lines.length - 1])) return text;
  const inner = lines.slice(1, -1);
  if (inner.some((line) => line.trimStart().startsWith('```'))) return text;
  return inner.join('\n');
}

// ── Image import ──────────────────────────────────────────────────────────────

// Comprime e insere cada arquivo. A referência gravada no body é
// ![alt](zk:img/<id>) — os bytes ficam no IndexedDB e no SQLite, nunca inline.
async function insertImageFiles(
  editor: Editor,
  files: File[],
  dropPos: number | null,
  onPendingDelta: (delta: number) => void,
  onError: (msg: string) => void,
  mode?: CompressionMode,
): Promise<void> {
  const images = files.filter(isImageFile);
  if (images.length === 0) return;

  let pos = dropPos;
  for (const file of images) {
    onPendingDelta(1);
    try {
      const { id } = await importImage(file, { mode });
      const content = { type: 'image', attrs: { src: `${ZK_IMG_PREFIX}${id}`, alt: '' } };
      if (pos === null) {
        editor.chain().focus().insertContent(content).run();
      } else {
        editor.chain().focus().insertContentAt(pos, content).run();
        pos = null; // as próximas seguem o cursor, já posicionado após a anterior
      }
    } catch (err) {
      // ImageUploadError = o servidor recusou de vez. A inserção acima não
      // chegou a acontecer (importImage lança antes), então o corpo não fica
      // com uma referência a bytes que só existem neste aparelho.
      onError(
        err instanceof ImageCompressError || err instanceof ImageUploadError
          ? err.message
          : 'Falha ao importar a imagem.',
      );
    } finally {
      onPendingDelta(-1);
    }
  }
}

// ── TableBubbleMenu ───────────────────────────────────────────────────────────

function TableBubbleMenu({ editor }: { editor: Editor }) {
  // ZK//OS: dentro de `.zk-edit` usa as classes do tema (zkos.css), como os popups `[[`/`/`.
  const themed = !!editor.view.dom.closest('.zk-edit');
  const btnClass = themed
    ? 'zk-table-menu-btn'
    : 'px-2 py-1 text-xs rounded hover:bg-zinc-200 dark:hover:bg-zinc-600 transition-colors whitespace-nowrap';
  const dangerClass = themed ? btnClass : `${btnClass} text-red-500 dark:text-red-400`;
  const dividerClass = themed ? 'zk-table-menu-sep' : 'w-px bg-zinc-300 dark:bg-zinc-600 self-stretch mx-0.5';
  const danger = themed ? '' : undefined;

  return (
    <BubbleMenu
      editor={editor}
      shouldShow={({ editor: e }) =>
        e.isActive('tableCell') || e.isActive('tableHeader')
      }
      className={
        themed
          ? 'zk-table-menu'
          : 'flex items-center gap-0.5 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 shadow-lg px-1 py-1 text-zinc-700 dark:text-zinc-200'
      }
    >
      <button type="button" className={btnClass} onClick={() => editor.chain().focus().addColumnBefore().run()} title="Coluna antes">← Col</button>
      <button type="button" className={btnClass} onClick={() => editor.chain().focus().addColumnAfter().run()} title="Coluna depois">Col →</button>
      <button type="button" className={dangerClass} data-danger={danger} onClick={() => editor.chain().focus().deleteColumn().run()} title="Deletar coluna">✕ Col</button>
      <div className={dividerClass} />
      <button type="button" className={btnClass} onClick={() => editor.chain().focus().addRowBefore().run()} title="Linha antes">↑ Linha</button>
      <button type="button" className={btnClass} onClick={() => editor.chain().focus().addRowAfter().run()} title="Linha depois">Linha ↓</button>
      <button type="button" className={dangerClass} data-danger={danger} onClick={() => editor.chain().focus().deleteRow().run()} title="Deletar linha">✕ Linha</button>
      <div className={dividerClass} />
      <button type="button" className={themed ? btnClass : `${btnClass} text-red-600 dark:text-red-500 font-medium`} data-danger={danger} onClick={() => editor.chain().focus().deleteTable().run()} title="Deletar tabela">✕ Tabela</button>
    </BubbleMenu>
  );
}

// ── CodeBlockNodeView ─────────────────────────────────────────────────────────

/** ZK//OS: blocos pesados aparecem renderizados no editor, com lápis para o código. */
const RenderedBlocksContext = createContext(false);

/** A seleção está dentro deste nó? (abre o código-fonte do bloco) */
function useSelectionInside(editor: Editor, getPos: () => number | undefined): boolean {
  const [inside, setInside] = useState(false);
  useEffect(() => {
    const check = () => {
      const pos = getPos();
      const node = typeof pos === 'number' ? editor.state.doc.nodeAt(pos) : null;
      if (!node || typeof pos !== 'number') return setInside(false);
      const { from, to } = editor.state.selection;
      setInside(from > pos && to < pos + node.nodeSize);
    };
    check();
    editor.on('selectionUpdate', check);
    editor.on('update', check);
    return () => {
      editor.off('selectionUpdate', check);
      editor.off('update', check);
    };
  }, [editor, getPos]);
  return inside;
}

/**
 * Lápis "editar código-fonte" dos diagramas (cifra e partitura têm o seu na barra
 * do bloco). Sempre montado e escondido por classe: montar/desmontar um nó editável
 * dentro do node view é uma mutação que o TipTap não ignora no iOS/Android.
 */
function PencilButton({ onClick, label, hidden }: { onClick: () => void; label: string; hidden: boolean }) {
  return (
    <button
      type="button"
      contentEditable={false}
      data-no-edit=""
      data-edit-source=""
      aria-label={label}
      title={label}
      // mousedown não pode mover a seleção do ProseMirror antes do clique.
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      // right-11: à esquerda do botão de ampliar (right-2) dos diagramas.
      className={`no-print absolute right-11 top-2 z-10 h-8 w-8 items-center justify-center rounded-md bg-zinc-100 text-sm text-zinc-400 transition-opacity hover:text-zinc-700 dark:bg-zinc-800 dark:hover:text-zinc-200 lg:h-7 lg:w-7 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 ${hidden ? 'hidden' : 'flex'}`}
    >
      ✎
    </button>
  );
}

const RENDERED_LANGS = ['plantuml', 'mermaid', 'chords', 'abc'];

function CodeBlockNodeView({ node, updateAttributes, editor, getPos }: {
  node: { attrs: { language?: string }; textContent: string };
  updateAttributes: (attrs: { language: string }) => void;
  editor: Editor;
  getPos: () => number | undefined;
}) {
  const language = node.attrs.language ?? '';
  const isMermaid = language === 'mermaid';
  const isDiagram = language === 'plantuml' || isMermaid;
  const renderedBlocks = useContext(RenderedBlocksContext);
  const isRenderedKind = renderedBlocks && RENDERED_LANGS.includes(language);
  const inside = useSelectionInside(editor, getPos);

  // Chamado sempre, mesmo para blocos que não são diagrama: o early return abaixo não
  // pode ficar antes de um hook.
  const diagramLayout = useDiagramLayout();

  // Debounced so a live diagram preview doesn't re-render on every keystroke —
  // the render engines (PlantUML and Mermaid) serialize renders in a queue.
  const [debouncedSource, setDebouncedSource] = useState(node.textContent);
  useEffect(() => {
    if (!isDiagram) return;
    const timer = setTimeout(() => setDebouncedSource(node.textContent), 500);
    return () => clearTimeout(timer);
  }, [node.textContent, isDiagram]);

  const codeArea = (
    <>
      <div
        contentEditable={false}
        className="flex items-center gap-1 px-4 pt-3 pb-0 font-mono text-sm text-zinc-400 dark:text-zinc-500 select-none"
      >
        <span>```</span>
        <input
          value={node.attrs.language ?? ''}
          onChange={(e) => updateAttributes({ language: e.target.value })}
          placeholder="linguagem"
          spellCheck={false}
          autoCorrect="off"
          autoCapitalize="off"
          className="bg-transparent outline-none text-zinc-600 dark:text-zinc-400 placeholder:text-zinc-300 dark:placeholder:text-zinc-600 w-28 min-w-0 font-mono text-sm"
        />
      </div>
      <NodeViewContent
        className="block px-4 py-2 font-mono text-sm text-zinc-800 dark:text-zinc-200 whitespace-pre"
      />
      <div
        contentEditable={false}
        className="px-4 pb-3 font-mono text-sm text-zinc-400 dark:text-zinc-500 select-none"
      >
        ```
      </div>
    </>
  );

  // "Salvar" da transposição: troca o conteúdo deste bloco numa transação (desfazível);
  // o autosave do editor persiste. `getPos` garante que só este bloco muda.
  const saveChords = (next: string) => {
    const pos = getPos();
    if (typeof pos !== 'number' || !editor.isEditable) return;
    const { state } = editor;
    const current = state.doc.nodeAt(pos);
    if (!current || current.type.name !== 'codeBlock') return;
    const from = pos + 1;
    const to = pos + current.nodeSize - 1;
    const tr = next ? state.tr.replaceWith(from, to, state.schema.text(next)) : state.tr.delete(from, to);
    editor.view.dispatch(tr);
  };

  const openSource = () => {
    const pos = getPos();
    if (typeof pos === 'number') editor.chain().focus().setTextSelection(pos + 1).run();
  };
  // Fechado: o botão de editar mora na barra da cifra/partitura.
  const editFromBar = isRenderedKind && !inside ? openSource : undefined;

  const renderedView =
    language === 'chords' ? (
      <Chords source={node.textContent} onSave={editor.isEditable ? saveChords : undefined} onEditSource={editFromBar} />
    ) : language === 'abc' ? (
      <AbcNotation source={node.textContent} onEditSource={editFromBar} />
    ) : isMermaid ? (
      <MermaidBlock source={debouncedSource} />
    ) : (
      <PlantUmlBlock source={debouncedSource} />
    );

  // Cifra no ZK//OS: o próprio texto é a folha (pintado por `createChordDecorations`).
  // Árvore fixa — nada aparece/some com o cursor (ver nota dos blocos renderizados).
  if (renderedBlocks && language === 'chords') {
    // −/+ transpõem o texto: uma transação, só as linhas que mudam, de baixo para
    // cima (posições acima não se deslocam; cursor numa linha de letra fica onde está).
    const transposeBlock = (semitones: number) => {
      const pos = getPos();
      if (typeof pos !== 'number' || !editor.isEditable) return;
      const { state } = editor;
      const current = state.doc.nodeAt(pos);
      if (!current || current.type.name !== 'codeBlock') return;
      const lines = current.textContent.split('\n');
      const starts: number[] = [];
      let offset = 0;
      for (const line of lines) {
        starts.push(offset);
        offset += line.length + 1;
      }
      let tr = state.tr;
      for (let i = lines.length - 1; i >= 0; i--) {
        const next = transposeLine(lines[i], semitones);
        if (next === lines[i]) continue;
        const from = pos + 1 + starts[i];
        tr = tr.insertText(next, from, from + lines[i].length);
      }
      if (tr.docChanged) editor.view.dispatch(tr);
    };
    // Botão não pode tirar o cursor do texto nem fechar o teclado do celular.
    const keepFocus = (e: { preventDefault(): void }) => e.preventDefault();
    const barBtn = 'flex h-6 w-6 items-center justify-center rounded text-base leading-none';
    return (
      <NodeViewWrapper as="div" data-code-block spellCheck={false} data-chords data-chords-direct className="my-3 overflow-hidden">
        <div contentEditable={false} data-chords-bar className="flex select-none items-center gap-1 px-3 py-1.5">
          <span className="flex-1 text-xs">cifra</span>
          {editor.isEditable && (
            <>
              <button type="button" onPointerDown={keepFocus} onMouseDown={keepFocus} onClick={() => transposeBlock(-1)} aria-label="Diminuir tom" title="Diminuir tom" className={barBtn}>
                −
              </button>
              <button type="button" onPointerDown={keepFocus} onMouseDown={keepFocus} onClick={() => transposeBlock(1)} aria-label="Aumentar tom" title="Aumentar tom" className={barBtn}>
                +
              </button>
            </>
          )}
        </div>
        {/* `style`: o NodeViewContent põe `white-space: pre-wrap` inline; a cifra não quebra
            (desalinharia acorde e letra) — linha longa rola. */}
        <NodeViewContent data-chords-sheet className="block overflow-x-auto p-3" style={{ whiteSpace: 'pre' }} />
      </NodeViewWrapper>
    );
  }

  // Blocos renderizados (ZK//OS): UMA árvore só, aberta ou fechada. O
  // NodeViewContent (contentDOM do ProseMirror) nunca muda de pai — fechado, a
  // coluna de código só ganha `hidden`. Trocar de árvore movia o contentDOM, e no
  // iOS/Android o TipTap não ignora essa mutação (`NodeView.ignoreMutation`): o
  // ProseMirror relia o DOM, a seleção alternava dentro/fora e o editor travava
  // num laço. Mudança de classe/atributo é ignorada.
  if (isRenderedKind) {
    const open = inside;
    const side = diagramLayout === 'side';
    const wrapperClass = !open
      ? 'group relative my-2'
      : isDiagram
        ? side
          ? 'group relative my-2 flex flex-col lg:flex-row overflow-hidden'
          : 'group relative my-2 flex flex-col overflow-hidden'
        : 'group relative my-2';
    const codeColClass = !open
      ? 'hidden'
      : isDiagram
        ? side
          ? 'lg:w-1/2 min-w-0 overflow-x-auto'
          : 'w-full min-w-0 overflow-x-auto'
        : 'min-w-0 overflow-x-auto';
    const renderColClass = !open
      ? 'min-w-0'
      : isDiagram
        ? side
          ? 'lg:w-1/2 min-w-0 max-h-64 lg:max-h-none overflow-y-auto p-2'
          : 'w-full min-w-0 max-h-64 lg:max-h-[32rem] overflow-y-auto p-2'
        : 'min-w-0 pt-2';
    return (
      <NodeViewWrapper as="div" data-code-block spellCheck={false} data-rendered data-open={open ? '' : undefined} className={wrapperClass}>
        <div data-code-col className={codeColClass}>{codeArea}</div>
        <div contentEditable={false} data-render-col className={renderColClass}>
          {renderedView}
        </div>
        {isDiagram && <PencilButton label="Editar código-fonte" hidden={open} onClick={openSource} />}
      </NodeViewWrapper>
    );
  }

  if (!isDiagram) {
    return (
      <NodeViewWrapper as="div" data-code-block spellCheck={false} className="my-2 rounded-lg bg-zinc-100 dark:bg-zinc-800 overflow-x-auto">
        {codeArea}
      </NodeViewWrapper>
    );
  }

  // Strings completas por variante — `lg:${...}` montado em runtime nunca chega
  // ao CSS gerado, o Tailwind varre o source estaticamente. Abaixo de `lg` as
  // duas variantes empilham; o que muda é só o que as variantes `lg:` fazem.
  const side = diagramLayout === 'side';
  const wrapperClass = side
    ? 'my-2 flex flex-col lg:flex-row rounded-lg bg-zinc-100 dark:bg-zinc-800 overflow-hidden'
    : 'my-2 flex flex-col rounded-lg bg-zinc-100 dark:bg-zinc-800 overflow-hidden';
  const codeColClass = side
    ? 'lg:w-1/2 min-w-0 overflow-x-auto'
    : 'w-full min-w-0 overflow-x-auto';
  const previewColClass = side
    ? 'lg:w-1/2 min-w-0 max-h-64 lg:max-h-none overflow-y-auto p-2 border-t border-zinc-200 dark:border-zinc-700 lg:border-t-0 lg:border-l'
    : 'w-full min-w-0 max-h-64 lg:max-h-[32rem] overflow-y-auto p-2 border-t border-zinc-200 dark:border-zinc-700';

  return (
    <NodeViewWrapper as="div" data-code-block spellCheck={false} className={wrapperClass}>
      <div className={codeColClass}>{codeArea}</div>
      <div contentEditable={false} className={previewColClass}>
        {renderedView}
      </div>
    </NodeViewWrapper>
  );
}

// Mermaid `mindmap` / PlantUML `@startmindmap`: one node per indented line.
function isMindmapCodeBlock(language: string | null | undefined, text: string): boolean {
  if (language === 'mermaid') return /^\s*mindmap\b/.test(text);
  if (language === 'plantuml') return /@startmindmap\b/.test(text);
  return false;
}

const CustomCodeBlock = CodeBlockExtension.extend({
  addNodeView() {
    return ReactNodeViewRenderer(CodeBlockNodeView);
  },
  addKeyboardShortcuts() {
    const parent = this.parent?.() ?? {};
    return {
      ...parent,
      // In a mindmap, Enter keeps the current line's indentation.
      Enter: (props) => {
        const { state } = this.editor;
        const { $from, from, to } = state.selection;
        const node = $from.parent;
        if (node.type.name !== 'codeBlock' || !$from.sameParent(state.selection.$to)) {
          return parent.Enter?.(props) ?? false;
        }
        if (!isMindmapCodeBlock(node.attrs.language, node.textContent)) {
          return parent.Enter?.(props) ?? false;
        }
        const before = node.textContent.slice(0, $from.parentOffset);
        const indent = /^[ \t]*/.exec(before.slice(before.lastIndexOf('\n') + 1))![0];
        this.editor.view.dispatch(state.tr.insertText('\n' + indent, from, to));
        return true;
      },
    };
  },
});

// ── Image chip ────────────────────────────────────────────────────────────────

// No editor a imagem vira um chip compacto em vez da imagem de verdade. Dois
// motivos: `<img src="zk:img/...">` não carrega (o navegador não conhece o
// scheme) e o nó ficava com altura zero — uma linha em branco invisível, que
// não dava nem para selecionar e apagar. Resolver o blob aqui também obrigaria
// a ler o IndexedDB a cada montagem enquanto se digita.
function ImageChipNodeView({ node, selected }: {
  node: { attrs: { src?: string; alt?: string } };
  selected: boolean;
}) {
  const src = node.attrs.src ?? '';
  const alt = node.attrs.alt ?? '';
  const isDrawing = src.startsWith(ZK_DRAW_PREFIX);
  const id = isDrawing
    ? src.slice(ZK_DRAW_PREFIX.length)
    : src.startsWith(ZK_IMG_PREFIX)
      ? src.slice(ZK_IMG_PREFIX.length)
      : src;
  const openDrawing = useContext(DrawingEditContext);
  const renderedBlocks = useContext(RenderedBlocksContext);

  if (renderedBlocks && (isDrawing || src.startsWith(ZK_IMG_PREFIX))) {
    return (
      <NodeViewWrapper as="div" className="relative my-2" data-rendered>
        <div
          contentEditable={false}
          data-selected={selected ? '' : undefined}
          className={selected ? 'rounded outline outline-2 outline-brand' : undefined}
        >
          {isDrawing ? <DrawingBlock id={id} alt={alt} /> : <ZettelImage id={id} alt={alt} />}
        </div>
      </NodeViewWrapper>
    );
  }

  return (
    <NodeViewWrapper as="div" className="my-2">
      <span
        contentEditable={false}
        title={alt || src}
        data-attach-chip=""
        data-selected={selected ? '' : undefined}
        className={`inline-flex select-none items-center gap-2 rounded-lg border px-3 py-2 text-sm transition-colors ${
          selected
            ? 'border-brand bg-brand/10 text-brand'
            : 'border-zinc-300 bg-zinc-100 text-zinc-600 dark:border-zinc-600 dark:bg-zinc-800 dark:text-zinc-300'
        }`}
      >
        <span aria-hidden>{isDrawing ? '✏️' : '🖼'}</span>
        <span className="font-medium">{alt || (isDrawing ? 'Desenho' : 'Imagem')}</span>
        <code className="rounded bg-black/5 px-1 py-0.5 text-xs dark:bg-white/10">
          {id.slice(0, 8)}
        </code>
        {isDrawing && openDrawing && (
          <button
            type="button"
            // mousedown não pode mover a seleção do ProseMirror antes do clique.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => openDrawing(id)}
            data-attach-edit=""
            className="rounded-md bg-brand px-2 py-0.5 text-xs font-medium text-white hover:opacity-90"
          >
            Editar
          </button>
        )}
      </span>
    </NodeViewWrapper>
  );
}

// tiptap-markdown herda `defaultMarkdownSerializer.nodes.image`, que só faz
// `state.write("![alt](src)")`. Isso é correto no schema padrão, onde a imagem
// é inline — mas aqui ela é registrada com `inline: false` (ver a lista de
// extensões), ou seja, é um nó de bloco. Sem `closeBlock`, `state.closed` nunca
// é setado, o `flushClose()` do bloco seguinte não emite `\n\n` e o próximo
// bloco sai colado na mesma linha (`![alt](zk:img/x)# Título`) — o heading vira
// texto cru no preview. A guarda `isInline` mantém a serialização correta caso
// a config volte um dia para imagem inline.
const ImageChip = Image.extend({
  addNodeView() {
    return ReactNodeViewRenderer(ImageChipNodeView);
  },
  addStorage() {
    return {
      ...this.parent?.(),
      markdown: {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        serialize(state: any, node: any) {
          const alt = state.esc(node.attrs.alt || '');
          const src = String(node.attrs.src || '').replace(/[()]/g, '\\$&');
          const title = node.attrs.title
            ? ` "${String(node.attrs.title).replace(/"/g, '\\"')}"`
            : '';
          state.write(`![${alt}](${src}${title})`);
          if (!node.type.isInline) state.closeBlock(node);
        },
        parse: {
          // markdown-it cuida do parse
        },
      },
    };
  },
});

// ── Linha em branco ───────────────────────────────────────────────────────────

// Markdown não representa parágrafo vazio: o serializador colapsa qualquer
// número deles num único `\n\n` e o markdown-it descarta linhas em branco no
// parse — uma linha em branco intencional sumia ao salvar. O NBSP é o menor
// caractere que sobrevive aos dois lados (`html: false` descarta `<br>`) e não
// colide com nenhuma sintaxe markdown. `state.write()` não escapa, então ele
// sai literal no body.
const BLANK_LINE_SENTINEL = '\u00A0';

const CustomParagraph = Paragraph.extend({
  addStorage() {
    return {
      ...this.parent?.(),
      markdown: {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        serialize(state: any, node: any, parent: any) {
          // Só no nível do doc: parágrafo vazio dentro de list item ou
          // blockquote é estrutura, não linha em branco — marcá-lo deixaria um
          // NBSP visível dentro do item. Célula de tabela nem passa por aqui
          // (o serializer de table chama renderInline direto no conteúdo).
          const isBlankLine = node.content.size === 0 && parent?.type?.name === 'doc';
          if (isBlankLine) state.write(BLANK_LINE_SENTINEL);
          else state.renderInline(node);
          state.closeBlock(node);
        },
        parse: {
          // markdown-it cuida do parse
        },
      },
    };
  },
});

// O markdown-it transforma a linha de sentinela em `<p> </p>`, ou seja, um
// parágrafo com um caractere de texto. Sem desfazer isso, o cursor encostaria
// num caractere invisível (Backspace apagaria o NBSP antes do parágrafo). Roda
// depois de cada setContent, fora do histórico para o Ctrl+Z não trazer o NBSP
// de volta.
function normalizeSentinelParagraphs(editor: Editor): void {
  const ranges: Array<{ from: number; to: number }> = [];
  // Só filhos diretos do doc, espelhando a regra do CustomParagraph: NBSP
  // dentro de list item ou blockquote é conteúdo do usuário, não sentinela.
  editor.state.doc.forEach((node, offset) => {
    if (node.type.name !== 'paragraph') return;
    if (node.textContent === BLANK_LINE_SENTINEL) {
      ranges.push({ from: offset + 1, to: offset + 1 + node.content.size });
    }
  });
  if (ranges.length === 0) return;

  const tr = editor.state.tr;
  // De trás para frente: apagar o último range não desloca os anteriores.
  for (let i = ranges.length - 1; i >= 0; i--) {
    tr.delete(ranges[i].from, ranges[i].to);
  }
  tr.setMeta('addToHistory', false);
  editor.view.dispatch(tr);
}

// ── TipTapEditor ──────────────────────────────────────────────────────────────

export const TipTapEditor = forwardRef<TipTapEditorHandle, Props>(
  function TipTapEditor({ value, onChange, placeholder, className, spellCheck, fontSize, zettels, onEditorReady, onPendingImagesChange, onCreateLink, renderedBlocks = false, onWikiLinkOpen }, ref) {
    const isExternalUpdate = useRef(false);
    const onWikiLinkOpenRef = useRef(onWikiLinkOpen);
    onWikiLinkOpenRef.current = onWikiLinkOpen;

    // Keep current zettels accessible inside extensions without recreating them
    const zettelsSuggestionRef = useRef<Zettel[]>([]);
    zettelsSuggestionRef.current = zettels ?? [];
    const onCreateLinkRef = useRef(onCreateLink);
    onCreateLinkRef.current = onCreateLink;


    // Popup state
    const [wikiPopup, setWikiPopup] = useState<WikiPopupState | null>(null);
    const [slashPopup, setSlashPopup] = useState<SlashPopupState | null>(null);
    /** Wiki link aberto no painel de edição (botão "editar" do hover). */
    const [linkEdit, setLinkEdit] = useState<WikiLinkEdit | null>(null);

    // Stable refs to popup setters (used inside extension closures)
    const setWikiPopupRef = useRef(setWikiPopup);
    setWikiPopupRef.current = setWikiPopup;
    const setSlashPopupRef = useRef(setSlashPopup);
    setSlashPopupRef.current = setSlashPopup;

    // Refs to popup component keyboard handlers
    const wikiPopupRef = useRef<WikiPopupHandle>(null);
    const slashPopupRef = useRef<SlashPopupHandle>(null);

    // ── Imagens ──
    const fileInputRef = useRef<HTMLInputElement>(null);
    const [pendingImages, setPendingImages] = useState(0);
    const [imageError, setImageError] = useState<string | null>(null);

    // Ref estável: o slash command é criado uma vez só (useMemo com deps vazias)
    // e não pode fechar sobre uma função recriada a cada render.
    const pickImagesRef = useRef<() => void>(() => {});
    pickImagesRef.current = () => fileInputRef.current?.click();

    // Câmera → recorte → inserção. O arquivo só entra no pipeline depois do "Usar".
    const cameraInputRef = useRef<HTMLInputElement>(null);
    const [cropFile, setCropFile] = useState<File | null>(null);
    const pickCameraRef = useRef<() => void>(() => {});
    pickCameraRef.current = () => cameraInputRef.current?.click();

    const onPendingImagesChangeRef = useRef(onPendingImagesChange);
    onPendingImagesChangeRef.current = onPendingImagesChange;

    // Contagem que trava o Salvar: imagens em voo + 1 enquanto um desenho está
    // sendo gravado no Dexie (o corpo nunca pode referenciar um id que ainda não
    // existe localmente).
    const pendingImagesRef = useRef(0);
    const bumpPending = useRef((delta: number) => {
      setPendingImages((n) => {
        const next = Math.max(0, n + delta);
        pendingImagesRef.current = next;
        onPendingImagesChangeRef.current?.(next + (getDrawingsBusy() ? 1 : 0));
        return next;
      });
    }).current;

    useEffect(() => {
      return subscribeDrawingsBusy(() => {
        onPendingImagesChangeRef.current?.(pendingImagesRef.current + (getDrawingsBusy() ? 1 : 0));
      });
    }, []);

    // ── Desenhos ──
    // Modal hospedado aqui para o chip, o `/desenho` e a toolbar mobile abrirem o mesmo.
    const editorForDrawingRef = useRef<Editor | null>(null);
    const drawingHost = useDrawingEditHost((id, result) => {
      // O desenho ficou sem conteúdo (fechado vazio ou descartado sem nada antes):
      // não deixa referência nem registro vazio para trás.
      if (result.outcome !== 'removed') return;
      void drawingStore.delete(id).catch(() => {});
      const ed = editorForDrawingRef.current;
      if (!ed || ed.isDestroyed) return;
      const positions: Array<{ from: number; to: number }> = [];
      ed.state.doc.descendants((node, pos) => {
        if (node.type.name === 'image' && node.attrs.src === `${ZK_DRAW_PREFIX}${id}`) {
          positions.push({ from: pos, to: pos + node.nodeSize });
        }
      });
      if (positions.length === 0) return;
      const chain = ed.chain();
      for (const { from, to } of positions.reverse()) chain.deleteRange({ from, to });
      chain.run();
    });
    const openDrawingRef = useRef(drawingHost.open);
    openDrawingRef.current = drawingHost.open;

    // Referência estável (o slash command é criado uma vez): gera o id, grava o
    // registro vazio, insere a referência no cursor e abre o editor. `range`
    // remove o `/desenho` digitado na mesma transação da inserção.
    const startDrawingRef = useRef<(ed: Editor, range?: { from: number; to: number }) => void>(() => {});
    startDrawingRef.current = (ed, range) => {
      const id = generateId();
      // A inserção é síncrona e numa transação só: o `range` do `/desenho` fica
      // inválido se o documento mudar entre o comando e a escrita. O modal, porém,
      // só abre depois que o registro vazio está gravado — ele lê o Dexie ao montar.
      const chain = ed.chain().focus();
      if (range) chain.deleteRange(range);
      chain.insertContent({ type: 'image', attrs: { src: `${ZK_DRAW_PREFIX}${id}`, alt: '' } }).run();
      void drawingStore
        .put(emptyDrawingRecord(id))
        .catch(() => {})
        .then(() => openDrawingRef.current(id));
    };

    // Extensions — stable (empty deps), communicate via refs
    const extensions = useMemo(() => {
      const wikiLinkPluginKey = new PluginKey('wikiLinkSuggestion');
      const slashCommandPluginKey = new PluginKey('slashCommandSuggestion');

      const WikiLinkExtension = Extension.create({
        name: 'wikiLinkSuggestion',
        addProseMirrorPlugins() {
          return [
            Suggestion<Zettel, Zettel>({
              pluginKey: wikiLinkPluginKey,
              editor: this.editor,
              char: '[[',
              allowSpaces: true,
              allowedPrefixes: null,
              // `allowSpaces` faz a query ir até o cursor: um `]` digitado à mão
              // (link já fechado) encerra a sugestão, senão o Enter seguinte
              // confirmaria "Criar «X]]»".
              // Cursor dentro de um link já fechado (clique para navegar, setas) também
              // não sugere: trocar só até o cursor deixaria `[[Novo]]resto]]`.
              allow: ({ state, range }) =>
                !state.doc.textBetween(range.from + 2, range.to).includes(']') &&
                !isLinkClosedAhead(state.doc.textBetween(range.to, state.doc.resolve(range.to).end(), undefined, '\n')),
              items: ({ query }) => {
                const { target, type } = splitLinkTarget(query);
                const raw = target.trim();
                const q = raw.toLowerCase();
                // `[[@` só oferece Referências; à mão, o link de fonte vale para qualquer tipo.
                const source = type === 'source-ref';
                const found = zettelsSuggestionRef.current
                  .filter((z) => (!q || z.title.toLowerCase().includes(q)) && (!source || isReference(z.id)))
                  .slice(0, 8);
                if (onCreateLinkRef.current && raw && !/[[\]|]/.test(raw) && !zettelsSuggestionRef.current.some((z) => z.title.toLowerCase() === q)) {
                  found.push(createLinkItem(raw, source ? CREATE_REF_ID : CREATE_LINK_ID));
                }
                return found;
              },
              command: ({ editor, range, props: zettel }) => {
                const typed = editor.state.doc.textBetween(range.from + 2, range.to);
                const { prefix, type } = splitLinkTarget(typed);
                if (zettel.id === CREATE_LINK_ID || zettel.id === CREATE_REF_ID) void onCreateLinkRef.current?.(zettel.title, type);
                editor
                  .chain()
                  .focus()
                  .deleteRange(range)
                  .insertContent(`[[${prefix}${zettel.title}]]`)
                  .run();
              },
              render: () => ({
                onStart: (props: SuggestionProps<Zettel, Zettel>) => {
                  setWikiPopupRef.current({
                    items: props.items,
                    command: props.command,
                    clientRect: props.clientRect,
                  });
                },
                onUpdate: (props: SuggestionProps<Zettel, Zettel>) => {
                  setWikiPopupRef.current({
                    items: props.items,
                    command: props.command,
                    clientRect: props.clientRect,
                  });
                },
                onExit: () => {
                  setWikiPopupRef.current(null);
                },
                onKeyDown: (props: SuggestionKeyDownProps) => {
                  if (props.event.key === 'Escape') {
                    // Só consome o Esc com o popup aberto; fechado, o Esc segue
                    // (a suggestion continua "ativa" enquanto o cursor está após um `[[`).
                    if (!wikiPopupRef.current) return false;
                    setWikiPopupRef.current(null);
                    props.event.stopPropagation(); // o Esc fechou só o popup; não sobe para sair da edição
                    return true;
                  }
                  return wikiPopupRef.current?.onKeyDown(props) ?? false;
                },
              }),
            }),
          ];
        },
      });

      const SlashCommandExtension = Extension.create({
        name: 'slashCommandSuggestion',
        addProseMirrorPlugins() {
          return [
            Suggestion<SlashCommand, SlashCommand>({
              pluginKey: slashCommandPluginKey,
              editor: this.editor,
              char: '/',
              startOfLine: true,
              items: ({ query }) => {
                const q = query.toLowerCase();
                return SLASH_COMMANDS.filter(
                  (c) => !q || c.label.toLowerCase().includes(q) || c.id.includes(q),
                );
              },
              command: ({ editor, range, props: cmd }) => {
                // deleteRange + insert must be one chained transaction, not two
                // separate .run() calls — a render cycle between them lets the
                // controlled-component value-sync effect reset the doc and
                // invalidate the second transaction's positions (RangeError).
                if (cmd.id === 'diagrama') {
                  editor.chain().focus().deleteRange(range).insertContent({
                    type: 'codeBlock',
                    attrs: { language: 'plantuml' },
                    content: [{ type: 'text', text: '@startuml\n\n@enduml' }],
                  }).run();
                } else if (cmd.id === 'mermaid') {
                  editor.chain().focus().deleteRange(range).insertContent({
                    type: 'codeBlock',
                    attrs: { language: 'mermaid' },
                    content: [{ type: 'text', text: 'flowchart TD\n  A --> B' }],
                  }).run();
                } else if (cmd.id === 'cifra') {
                  editor.chain().focus().deleteRange(range).insertContent({
                    type: 'codeBlock',
                    attrs: { language: 'chords' },
                    content: [],
                  }).run();
                } else if (cmd.id === 'partitura') {
                  editor.chain().focus().deleteRange(range).insertContent({
                    type: 'codeBlock',
                    attrs: { language: 'abc' },
                    content: [],
                  }).run();
                } else if (cmd.id === 'link') {
                  editor.chain().focus().deleteRange(range).insertContent('[[').run();
                } else if (cmd.id === 'tabela') {
                  editor.chain().focus().deleteRange(range).insertTable({ rows: 3, cols: 2, withHeaderRow: true }).run();
                } else if (cmd.id === 'codigo') {
                  editor.chain().focus().deleteRange(range).insertContent({
                    type: 'codeBlock',
                    attrs: { language: '' },
                    content: [],
                  }).run();
                } else if (cmd.id === 'desenho') {
                  startDrawingRef.current(editor, range);
                } else if (cmd.id === 'imagem') {
                  // Remove o /... na mesma transação; o seletor de arquivo abre
                  // depois e a inserção acontece quando a compressão termina.
                  editor.chain().focus().deleteRange(range).run();
                  pickImagesRef.current();
                }
              },
              render: () => ({
                onStart: (props: SuggestionProps<SlashCommand, SlashCommand>) => {
                  setSlashPopupRef.current({
                    items: props.items,
                    command: props.command,
                    clientRect: props.clientRect,
                  });
                },
                onUpdate: (props: SuggestionProps<SlashCommand, SlashCommand>) => {
                  setSlashPopupRef.current({
                    items: props.items,
                    command: props.command,
                    clientRect: props.clientRect,
                  });
                },
                onExit: () => {
                  setSlashPopupRef.current(null);
                },
                onKeyDown: (props: SuggestionKeyDownProps) => {
                  if (props.event.key === 'Escape') {
                    // Só consome o Esc com o popup aberto; fechado, o Esc segue.
                    if (!slashPopupRef.current) return false;
                    setSlashPopupRef.current(null);
                    props.event.stopPropagation(); // o Esc fechou só o popup; não sobe para sair da edição
                    return true;
                  }
                  return slashPopupRef.current?.onKeyDown(props) ?? false;
                },
              }),
            }),
          ];
        },
      });

      // MarkdownTightLists (inside tiptap-markdown) only covers bulletList/orderedList.
      // Without tight:true on taskList, renderList() outputs blank lines between items.
      const TaskListTightFix = Extension.create({
        name: 'taskListTightFix',
        addGlobalAttributes() {
          return [{
            types: ['taskList'],
            attributes: {
              tight: {
                default: true,
                parseHTML: (el) => el.getAttribute('data-tight') === 'true' || !el.querySelector('p'),
                renderHTML: (attrs) => attrs.tight ? { 'data-tight': 'true' } : {},
              },
            },
          }];
        },
      });

      // Neither TaskItem nor ListItem bind Tab by default; without this, Tab inside
      // a code block or list falls through to the browser's default focus traversal.
      // Anything else (paragraph, heading, table) returns false to keep keyboard navigation.
      const ListKeymap = Extension.create({
        name: 'listKeymap',
        addKeyboardShortcuts() {
          return {
            Tab: () =>
              shiftCodeBlockIndent(this.editor, false) ||
              this.editor.commands.sinkListItem('taskItem') ||
              this.editor.commands.sinkListItem('listItem'),
            'Shift-Tab': () =>
              shiftCodeBlockIndent(this.editor, true) ||
              this.editor.commands.liftListItem('taskItem') ||
              this.editor.commands.liftListItem('listItem'),
          };
        },
      });

      const LeadingNodeEscape = Extension.create({
        name: 'leadingNodeEscape',
        addKeyboardShortcuts() {
          return {
            ArrowUp: () => canEscapeLeadingBlock(this.editor) ? escapeLeadingBlock(this.editor) : false,
          };
        },
      });

      // O nível do heading não é texto (`##` virou nó), então não há o que apagar para
      // mudar de nível. Backspace no início do heading o devolve a parágrafo — daí
      // `# `…`###### ` valem de novo. Prioridade acima do keymap do core, que fundiria a
      // linha com a anterior; o undo do input rule (Backspace logo após `## `) vem antes.
      const HeadingBackspace = Extension.create({
        name: 'headingBackspace',
        priority: 101,
        addKeyboardShortcuts() {
          return {
            Backspace: () => {
              const { selection } = this.editor.state;
              const { $from, empty } = selection;
              if (!empty || $from.parentOffset !== 0 || $from.parent.type.name !== 'heading') {
                return false;
              }
              return this.editor.commands.undoInputRule() || this.editor.commands.setParagraph();
            },
          };
        },
      });

      return [
        // paragraph desligado no StarterKit para o CustomParagraph assumir a
        // serialização markdown (parágrafo vazio → sentinela NBSP).
        StarterKit.configure({
          codeBlock: false,
          link: false,
          paragraph: false,
          // Código inline não passa pela correção ortográfica (change remover-galaxia).
          code: { HTMLAttributes: { spellcheck: 'false' } },
        }),
        CustomParagraph,
        CustomCodeBlock,
        Table.configure({ resizable: false }),
        TableRow,
        TableHeader,
        TableCell,
        TaskList,
        TaskItem.configure({ nested: true, HTMLAttributes: { 'data-type': 'taskItem' } }),
        TaskListTightFix,
        ListKeymap,
        ListEnter,
        TaskBackspace,
        LeadingNodeEscape,
        HeadingBackspace,
        // allowBase64 desligado de propósito: bytes inline no body multiplicariam
        // tamanho em cada salto (IndexedDB, fila de sync, SQLite, export, PDF).
        ImageChip.configure({ inline: false, allowBase64: false }),
        Markdown.configure({ html: false, transformCopiedText: true }),
        Placeholder.configure({ placeholder: placeholder ?? '' }),
        WikiLinkExtension,
        SlashCommandExtension,
        createWikiLinkDecorations(() => onWikiLinkOpenRef.current, setLinkEdit),
        createCodeHighlight(RENDERED_LANGS),
        createChordDecorations(),
        createListTreeDecorations(),
      ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const onEditorReadyRef = useRef(onEditorReady);
    onEditorReadyRef.current = onEditorReady;

    // editorProps é montado antes de `editor` existir; a ref quebra o ciclo.
    const editorRef = useRef<Editor | null>(null);

    const editor = useEditor({
      extensions,
      content: escapeMarkdownLinksForParse(value),
      editorProps: {
        attributes: {
          spellcheck: spellCheck ? 'true' : 'false',
          class: 'tiptap-body',
        },
        // View-level props win over plugin props in EditorView.someProp, so this
        // runs before tiptap-markdown's serializer. Returning '' is falsy, so
        // non-code slices fall through to it and still copy as Markdown. Slices
        // touching a table are copied as plain text (it would write "[table]").
        clipboardTextSerializer: (slice) =>
          isCodeOnlySlice(slice)
            ? slice.content.textBetween(0, slice.content.size, '\n')
            : sliceHasTable(slice)
              ? tableSliceToText(slice)
              : '',
        // Safety net for text copied from outside the app that arrives fenced.
        handlePaste: (view, event) => {
          const inCode = view.state.selection.$from.parent.type.spec.code;
          // Arquivos de imagem são tratados antes do early-return de código:
          // dentro de um code block a colagem de imagem não faz sentido, então
          // só interceptamos fora dele.
          if (!inCode) {
            const files = Array.from(event.clipboardData?.files ?? []).filter(isImageFile);
            if (files.length > 0 && editorRef.current) {
              event.preventDefault();
              void insertImageFiles(editorRef.current, files, null, bumpPending, setImageError);
              return true;
            }
          }
          if (!inCode) return false;
          const text = event.clipboardData?.getData('text/plain');
          if (!text) return false;
          const stripped = stripSingleFence(text);
          if (stripped === text) return false; // nothing to strip — native paste
          view.dispatch(view.state.tr.insertText(stripped).scrollIntoView());
          return true;
        },
        handleDrop: (view, event) => {
          const dragEvent = event as DragEvent;
          const files = Array.from(dragEvent.dataTransfer?.files ?? []).filter(isImageFile);
          if (files.length === 0 || !editorRef.current) return false;
          event.preventDefault();
          const coords = view.posAtCoords({ left: dragEvent.clientX, top: dragEvent.clientY });
          void insertImageFiles(
            editorRef.current,
            files,
            coords?.pos ?? null,
            bumpPending,
            setImageError,
          );
          return true;
        },
      },
      onCreate({ editor }) {
        editorRef.current = editor;
        // O `content:` inicial já passou pelo markdown-it: as sentinelas viraram
        // parágrafos com um NBSP dentro. isExternalUpdate silencia o onUpdate da
        // transação — o valor serializado seria idêntico ao recebido de qualquer
        // forma, mas não faz sentido notificar mudança que o usuário não fez.
        isExternalUpdate.current = true;
        normalizeSentinelParagraphs(editor);
        isExternalUpdate.current = false;
        onEditorReadyRef.current?.(editor);
      },
      onUpdate({ editor }) {
        if (isExternalUpdate.current) return;
        onChange(serializeToMarkdown(editor));
      },
    });

    // Sync external value changes without resetting caret mid-typing
    useEffect(() => {
      if (!editor) return;
      const current = serializeToMarkdown(editor);
      if (current.trim() === value.trim()) return;
      const anchor = editor.state.selection.anchor;
      isExternalUpdate.current = true;
      editor.commands.setContent(escapeMarkdownLinksForParse(value));
      normalizeSentinelParagraphs(editor);
      isExternalUpdate.current = false;
      const maxPos = editor.state.doc.content.size;
      editor.commands.setTextSelection(Math.min(anchor, maxPos));
    }, [value, editor]);

    useImperativeHandle(ref, () => ({
      focus(opts?: { scrollIntoView?: boolean }) {
        if (opts) editor?.commands.focus(undefined, opts);
        else editor?.commands.focus('start');
      },
      focusEnd() { editor?.commands.focus('end'); },
      focusAt(anchor) { if (editor) placeCaret(editor, anchor); },
      insertCodeBlock(language: string, template = '') {
        if (!editor) return;
        editor
          .chain()
          .focus()
          .insertContent({
            type: 'codeBlock',
            attrs: { language },
            content: template ? [{ type: 'text', text: template }] : [],
          })
          .run();
      },
      pickImages() { pickImagesRef.current(); },
      pickCamera() { pickCameraRef.current(); },
      insertDrawing() { if (editor) startDrawingRef.current(editor); },
    }), [editor, pickImagesRef]);

    editorForDrawingRef.current = editor;

    return (
      <>
        <DrawingEditContext.Provider value={drawingHost.open}>
          <RenderedBlocksContext.Provider value={renderedBlocks}>
            <EditorContent
              editor={editor}
              className={className}
              style={fontSize ? ({ '--input-font-size': `${fontSize}px` } as React.CSSProperties) : undefined}
            />
          </RenderedBlocksContext.Provider>
        </DrawingEditContext.Provider>
        {drawingHost.modal}
        {wikiPopup && (
          <WikiLinkPopup
            ref={wikiPopupRef}
            items={wikiPopup.items}
            command={wikiPopup.command}
            clientRect={wikiPopup.clientRect}
            themed={!!editor?.view.dom.closest('.zk-edit')}
          />
        )}
        {linkEdit && editor && (
          <WikiLinkEditPanel
            key={`${linkEdit.from}:${linkEdit.text}`}
            editor={editor}
            edit={linkEdit}
            zettels={zettels ?? []}
            onClose={() => setLinkEdit(null)}
          />
        )}
        {slashPopup && (
          <SlashCommandPopup
            ref={slashPopupRef}
            items={slashPopup.items}
            command={slashPopup.command}
            clientRect={slashPopup.clientRect}
            themed={!!editor?.view.dom.closest('.zk-edit')}
          />
        )}
        {editor && <TableBubbleMenu editor={editor} />}
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          multiple
          className="hidden"
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = ''; // permite reescolher o mesmo arquivo depois
            if (files.length > 0 && editor) {
              void insertImageFiles(editor, files, null, bumpPending, setImageError);
            }
          }}
        />
        <input
          ref={cameraInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) setCropFile(file);
          }}
        />
        {cropFile && (
          <PhotoCropModal
            file={cropFile}
            onCancel={() => setCropFile(null)}
            onConfirm={(cropped, mode) => {
              setCropFile(null);
              if (editor) void insertImageFiles(editor, [cropped], null, bumpPending, setImageError, mode);
            }}
          />
        )}
        {imageError && (
          <div
            role="alert"
            className="mt-2 flex items-start justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-200"
          >
            <span>{imageError}</span>
            <button
              type="button"
              onClick={() => setImageError(null)}
              className="shrink-0 font-medium underline"
            >
              Fechar
            </button>
          </div>
        )}
      </>
    );
  },
);
