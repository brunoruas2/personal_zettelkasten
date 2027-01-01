'use client';

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import ReactDOM from 'react-dom';
import type { Editor } from '@tiptap/react';
import { closeHistory } from '@tiptap/pm/history';
import { formatLink, parseLinks, type LinkType, type ZettelMeta } from '@zettelkasten/core';
import type { WikiLinkEdit } from '../lib/editorDecorations';
import { isReference } from '../lib/references';

const KINDS: { type?: LinkType; label: string }[] = [
  { label: 'conhecimento' },
  { type: 'parent-ref', label: 'pai' },
  { type: 'source-ref', label: 'fonte' },
];
const MAX_SUGGESTIONS = 6;
const GAP = 6;

/**
 * Edita um `[[link]]` do texto: tipo da conexão, alvo e rótulo. Aplicar troca só
 * aquele link, numa transação (um desfazer). `Esc`, cancelar, clicar fora ou o
 * documento mudar por baixo fecham sem alterar nada.
 */
export function WikiLinkEditPanel({
  editor,
  edit,
  zettels,
  onClose,
}: {
  editor: Editor;
  edit: WikiLinkEdit;
  zettels: ZettelMeta[];
  onClose: () => void;
}) {
  const initial = useMemo(() => parseLinks(edit.text)[0], [edit.text]);
  const [type, setType] = useState<LinkType | undefined>(initial?.type);
  const [target, setTarget] = useState(initial?.target ?? '');
  const [label, setLabel] = useState(initial?.alias ?? '');
  const [listOpen, setListOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const boxRef = useRef<HTMLDivElement>(null);
  const targetRef = useRef<HTMLInputElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const q = target.trim().toLowerCase();
  const exists = useMemo(() => zettels.some((z) => z.title.trim().toLowerCase() === q), [zettels, q]);
  const suggestions = useMemo(
    () =>
      listOpen
        ? zettels
            .filter((z) => z.title.trim() && z.title.toLowerCase().includes(q) && (type !== 'source-ref' || isReference(z.id)))
            .slice(0, MAX_SUGGESTIONS)
        : [],
    [listOpen, zettels, q, type],
  );
  const text = formatLink(target, type, label);

  useEffect(() => {
    targetRef.current?.focus({ preventScroll: true });
    targetRef.current?.select();
  }, []);

  // As posições do link só valem para este documento.
  useEffect(() => {
    const close = () => onCloseRef.current();
    const outside = (e: PointerEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) close();
    };
    editor.on('update', close);
    document.addEventListener('pointerdown', outside, true);
    return () => {
      editor.off('update', close);
      document.removeEventListener('pointerdown', outside, true);
    };
  }, [editor]);

  // Abaixo do link; acima dele se não couber.
  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const { rect } = edit;
    const below = rect.bottom + GAP;
    const above = rect.top - GAP - el.offsetHeight;
    el.style.left = `${Math.max(4, Math.min(rect.left, window.innerWidth - el.offsetWidth - 4))}px`;
    el.style.top = `${below + el.offsetHeight > window.innerHeight && above >= 4 ? above : below}px`;
  });

  const cancel = () => {
    onClose();
    editor.view.focus();
  };

  const apply = () => {
    if (!text) return;
    onClose();
    const { state, view } = editor;
    if (text !== edit.text && state.doc.textBetween(edit.from, edit.to, undefined, '\n') === edit.text) {
      // `closeHistory`: não se junta ao que foi digitado logo antes.
      view.dispatch(closeHistory(state.tr).insertText(text, edit.from, edit.to));
    }
    view.focus();
  };

  const choose = (z: ZettelMeta) => {
    setTarget(z.title);
    setListOpen(false);
    setActive(-1);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    // Os atalhos do app (Esc sai do editor, Alt+…) não valem aqui dentro.
    e.stopPropagation();
    if (e.key === 'Escape') {
      e.preventDefault();
      cancel();
    } else if (e.key === 'Enter' && e.target instanceof HTMLInputElement) {
      e.preventDefault();
      const z = suggestions[active];
      if (z) choose(z);
      else apply();
    }
  };

  const themed = !!editor.view.dom.closest('.zk-edit');
  const head = type === 'source-ref' ? 'Fonte' : type === 'parent-ref' ? 'Pai' : 'Alvo';

  return ReactDOM.createPortal(
    <div
      ref={boxRef}
      role="dialog"
      aria-label="Editar conexão"
      className={`zk-link-edit${themed ? ' zk-popup' : ' zk-link-edit--plain'}`}
      onKeyDown={onKeyDown}
    >
      <div role="radiogroup" aria-label="Tipo da conexão" className="zk-link-edit-kinds">
        {KINDS.map((k) => (
          <button
            key={k.label}
            type="button"
            role="radio"
            aria-checked={type === k.type}
            onClick={() => {
              setType(k.type);
              setActive(-1);
            }}
          >
            {k.label}
          </button>
        ))}
      </div>
      <label>
        <span>{head}</span>
        <input
          ref={targetRef}
          value={target}
          role="combobox"
          aria-expanded={suggestions.length > 0}
          aria-controls="zk-link-edit-list"
          onChange={(e) => {
            setTarget(e.target.value);
            setListOpen(true);
            setActive(-1);
          }}
          onKeyDown={(e) => {
            if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
            e.preventDefault();
            if (!listOpen) setListOpen(true);
            else setActive((i) => Math.max(-1, Math.min(suggestions.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1))));
          }}
        />
      </label>
      {suggestions.length > 0 && (
        <div id="zk-link-edit-list" role="listbox" className="zk-link-edit-list">
          {suggestions.map((z, i) => (
            <button
              key={z.id}
              type="button"
              role="option"
              aria-selected={i === active}
              className={`zk-popup-item w-full truncate text-left${i === active ? ' zk-popup-item-active' : ''}`}
              onClick={() => choose(z)}
            >
              {z.title}
            </button>
          ))}
        </div>
      )}
      <label>
        <span>{type === 'source-ref' ? 'Ponto exato' : 'Rótulo'}</span>
        <input value={label} placeholder="opcional" onFocus={() => setListOpen(false)} onChange={(e) => setLabel(e.target.value)} />
      </label>
      <div className="zk-link-edit-foot">
        <span>{!text ? 'alvo ou rótulo inválido' : exists ? '' : 'zettel ainda não existe'}</span>
        <button type="button" onClick={cancel}>
          cancelar
        </button>
        <button type="button" data-primary onClick={apply} disabled={!text}>
          aplicar
        </button>
      </div>
    </div>,
    document.body,
  );
}
