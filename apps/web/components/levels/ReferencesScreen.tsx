'use client';

import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { STUDY_TITLE, partAtStop, plainStop, setStopPoint, setStudying, shelfRows, withParts, type ShelfRow, type ZettelMeta } from '@zettelkasten/core';
import { useRefsStore } from '../../store/useRefsStore';
import { useZettelStore } from '../../store/useZettelStore';
import { useLinkIndex } from '../../hooks/useLinkIndex';
import { isBodyMissing, loadZettel } from '../../lib/bodySync';
import { NeonButton, StatusBar, TitleBar, Win } from '../zkos';
import { useLevelActions } from './actions';
import { DEFAULT_ACCENT, useLevelsEnv } from './LevelsContext';
import { useShelf, type ShelfData } from './useShelf';

/** Distância entre níveis e centro da bolinha raiz (px), como na árvore de listas. */
const STEP = 20;
const ROOT_X = 15;
const railX = (depth: number) => ROOT_X + depth * STEP - 1;
const treeColor = (depth: number) => `var(--zk-tree-${depth % 6})`;

/**
 * Troca um trecho do corpo atual do zettel. Lê na hora (baixa se estiver
 * desatualizado) e nunca grava sobre corpo velho. Devolve o erro, ou `null`.
 */
async function editBody(id: string, change: (body: string) => string | null): Promise<string | null> {
  try {
    const { zettel, stale } = await loadZettel(id);
    if (!zettel || stale || isBodyMissing(zettel)) return 'Este aparelho não tem a versão mais nova do texto. Conecte-se e tente de novo.';
    const next = change(zettel.body);
    if (next === null) return `A linha em "${STUDY_TITLE}" tem outro texto, ou o título não cabe num link. Edite no Foco.`;
    if (next !== zettel.body) await useZettelStore.getState().updateZettel(id, { body: next });
    return null;
  } catch (err) {
    console.error('[referências]', err);
    return 'Não foi possível gravar.';
  }
}

/** Tela de referências: o que está em estudo, a estante e o que nasceu de cada uma (spec reference-shelf). `leaving`: já fechada, sumindo em fade. */
export function ReferencesScreen({ leaving }: { leaving: boolean }) {
  const data = useShelf();
  const { isMobile } = useLevelsEnv();
  const { sel, detail: detailNow, select, close, closeDetail } = useRefsStore();
  const { refs, shelf, studying } = data;
  // Fechar zera `detail`: enquanto some, a tela continua como estava.
  const detailRef = useRef(detailNow);
  useEffect(() => {
    if (!leaving) detailRef.current = detailNow;
  }, [leaving, detailNow]);
  const detail = leaving ? detailRef.current : detailNow;

  const current = useMemo(() => {
    if (sel && refs.has(sel)) return sel;
    return studying[0] ?? shelf.roots.find((r) => shelf.children.has(r)) ?? shelf.roots[0] ?? null;
  }, [sel, refs, studying, shelf]);

  // Esc fecha (fora de campo de texto; modal aberto trata o próprio Esc antes).
  useEffect(() => {
    if (leaving) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (e.target instanceof HTMLInputElement || document.querySelector('.zk-modal, .zk-menu')) return;
      e.preventDefault();
      close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [close, leaving]);

  const pick = (id: string) => select(id, isMobile);
  const list = !isMobile || !detail || !current;

  let content;
  if (!data.ready) content = <p className="zk-refs-empty p-4">carregando…</p>;
  else if (refs.size === 0) content = <p className="zk-refs-empty p-4">Nenhum zettel do tipo Referência ainda. Escreva [[@Título do livro]] numa nota para criar o primeiro.</p>;
  else if (isMobile) {
    content = (
      <div className="zk-refs-stack min-h-0 flex-1 overflow-y-auto overscroll-contain" key={list ? 'lista' : current}>
        {list ? (
          <>
            <Studying data={data} current={null} onPick={pick} />
            <ShelfTree data={data} current={null} onPick={pick} />
          </>
        ) : (
          <>
            <NeonButton onClick={closeDetail} className="ml-3 mt-3 self-start">
              ◄ ESTANTE
            </NeonButton>
            <Reference key={current} id={current!} data={data} onPick={pick} />
          </>
        )}
      </div>
    );
  } else {
    content = (
      <>
        <Studying data={data} current={current} onPick={pick} />
        <div className="zk-refs-cols">
          <ShelfTree data={data} current={current} onPick={pick} />
          {current && <Reference key={current} id={current} data={data} onPick={pick} />}
        </div>
      </>
    );
  }

  return (
    <div inert={leaving} data-leaving={leaving || undefined} className={`zk-desk zk-refs absolute inset-0 z-[8] flex ${isMobile ? 'p-2' : 'px-6 pb-6 pt-5'}`}>
      <Win accent={DEFAULT_ACCENT} label="Referências" as="section" className="min-h-0 min-w-0 flex-1">
        <TitleBar onClose={close} closeLabel="Fechar referências">
          REFERENCIAS.EXE
        </TitleBar>
        {content}
        {!isMobile && <StatusBar left="clique numa parte para abrir no foco" />}
      </Win>
    </div>
  );
}

interface PartProps {
  data: ShelfData;
  current: string | null;
  onPick: (id: string) => void;
}

function Studying({ data, current, onPick }: PartProps) {
  const { studying, nameOf, info } = data;
  return (
    <section aria-label="Estudando agora" className="zk-refs-study">
      <h2 className="zk-refs-h">// ESTUDANDO AGORA · {studying.length}</h2>
      {studying.length === 0 ? (
        <p className="zk-refs-empty">Nada na lista de &quot;{STUDY_TITLE}&quot;. Escolha uma referência e use ESTUDAR.</p>
      ) : (
        <div className="zk-refs-cards">
          {studying.map((id) => (
            <button key={id} type="button" className="zk-refs-item zk-refs-card" aria-current={id === current || undefined} onClick={() => onPick(id)}>
              <span className="zk-refs-card-name">{nameOf(id)}</span>
              <span>
                <span className="text-zk-dim">parei em: </span>
                {plainStop(info(id)?.stop ?? '') || 'sem ponto marcado'}
              </span>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

function ShelfTree({ data, current, onPick }: PartProps) {
  const { shelf, studying, nameOf } = data;
  const { rows, loose } = useMemo(() => shelfRows(shelf, new Set(current ? [...studying, current] : studying)), [shelf, studying, current]);
  const row = (r: ShelfRow) => (
    <li key={r.id} className="relative">
      <button
        type="button"
        className="zk-refs-row"
        data-root={r.depth === 0 || undefined}
        aria-current={r.id === current || undefined}
        onClick={() => onPick(r.id)}
        style={{ paddingLeft: ROOT_X + r.depth * STEP + 13 }}
      >
        <span className="min-w-0 flex-1 break-words">{nameOf(r.id)}</span>
        {studying.includes(r.id) && <span className="flex-none text-zk-amber">AGORA</span>}
      </button>
      <Branch row={r} />
    </li>
  );
  return (
    <nav aria-label="Estante" className="zk-refs-shelf">
      <h2 className="zk-refs-h">// ESTANTE</h2>
      <ul>{rows.map(row)}</ul>
      {loose.length > 0 && (
        <>
          <h2 className="zk-refs-h !mt-4">// AVULSAS · {loose.length}</h2>
          <ul>{loose.map((id) => row({ id, depth: 0, rails: [], last: true, open: false }))}</ul>
        </>
      )}
    </nav>
  );
}

/** Trilhas de uma linha: mesma geometria da árvore de listas (`zkos.css`, data-zk-tree). */
function Branch({ row: { depth, rails, last, open } }: { row: ShelfRow }) {
  return (
    <span aria-hidden="true" className="zk-refs-branch">
      {rails.map((d) => (
        <i key={d} style={{ left: railX(d - 1), top: 0, bottom: 0, width: 2, background: treeColor(d) }} />
      ))}
      {depth > 0 && !last && <i style={{ left: railX(depth - 1), top: 0, bottom: 0, width: 2, background: treeColor(depth) }} />}
      {depth > 0 && (
        <i
          style={{
            left: railX(depth - 1),
            top: 0,
            width: STEP - 2,
            height: 'calc(50% + 1px)',
            borderLeft: `2px solid ${treeColor(depth)}`,
            borderBottom: `2px solid ${treeColor(depth)}`,
            borderBottomLeftRadius: last ? 8 : 0,
          }}
        />
      )}
      {open && <i style={{ left: railX(depth), top: '50%', bottom: 0, width: 2, background: treeColor(depth + 1) }} />}
      <i style={{ left: ROOT_X + depth * STEP - 4.5, top: 'calc(50% - 4.5px)', width: 9, height: 9, borderRadius: '50%', background: treeColor(depth) }} />
    </span>
  );
}

/** A referência escolhida: ponto de parada, partes e o que nasceu dela. Remonta ao trocar de referência. */
function Reference({ id, data, onPick }: { id: string; data: ShelfData; onPick: (id: string) => void }) {
  const { shelf, refs, info, nameOf, studying, studyId } = data;
  const actions = useLevelActions();
  const index = useLinkIndex();
  const excluded = useZettelStore((s) => s.graphExcludedTags);
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const title = refs.get(id)?.title.trim() || 'Sem título';
  const mine = info(id);
  const stop = mine?.stop ?? '';
  const on = studying.includes(id);
  const parts = useMemo(() => shelf.children.get(id) ?? [], [shelf, id]);
  const here = useMemo(() => partAtStop(stop, parts.map((p) => refs.get(p)?.title ?? '')), [stop, parts, refs]);

  const path: string[] = [];
  for (let p = shelf.parent.get(id); p; p = shelf.parent.get(p)) path.unshift(p);

  // Notas que citam a referência ou algo dentro dela; a origem é a mais interna.
  const born = useMemo(() => {
    const ex = new Set(excluded);
    const from = new Map<string, { z: ZettelMeta; ref: string }>();
    for (const r of withParts(shelf, id)) {
      for (const z of index.derived(r)) {
        if (!refs.has(z.id) && !z.tags.some((t) => ex.has(t))) from.set(z.id, { z, ref: r });
      }
    }
    return [...from.values()];
  }, [shelf, id, index, refs, excluded]);

  const run = async (job: () => Promise<string | null>) => {
    setBusy(true);
    const err = await job();
    setBusy(false);
    setError(err);
    return err === null;
  };
  const saveStop = async (e: FormEvent) => {
    e.preventDefault();
    if (draft !== null && (await run(() => editBody(id, (b) => setStopPoint(b, draft))))) setDraft(null);
  };
  const toggleStudy = () =>
    run(async () => {
      if (studyId) return editBody(studyId, (b) => setStudying(b, title, !on));
      const body = setStudying('', title, true);
      if (body === null) return 'O título desta referência não cabe num link. Renomeie-a no Foco.';
      try {
        await useZettelStore.getState().createZettel({ title: STUDY_TITLE, body, tags: [] });
        return null;
      } catch (err) {
        console.error('[referências]', err);
        return 'Não foi possível gravar.';
      }
    });

  return (
    <>
      <section aria-label={title} className="zk-refs-main">
        <div className="zk-refs-head">
          {path.length > 0 && (
            <nav aria-label="Dentro de" className="flex flex-wrap items-center gap-x-1 text-zk-dim">
              {path.map((p, i) => (
                <span key={p}>
                  {i > 0 && <span aria-hidden="true">/ </span>}
                  <button type="button" className="zk-refs-crumb" onClick={() => onPick(p)}>
                    {nameOf(p)}
                  </button>
                </span>
              ))}
            </nav>
          )}
          <h1 className="zk-refs-title">{title}</h1>
          {draft === null ? (
            <div className="zk-refs-stop">
              <span className="min-w-0 flex-1 break-words">
                <span className="text-zk-dim">parei em: </span>
                {plainStop(stop) || 'sem ponto marcado'}
              </span>
              <NeonButton onClick={() => setDraft(stop)} disabled={!mine || busy} aria-label="Mudar o ponto de parada">
                MUDAR
              </NeonButton>
            </div>
          ) : (
            <form className="zk-refs-stop" onSubmit={(e) => void saveStop(e)}>
              <input
                autoFocus
                aria-label="Parei em"
                placeholder="capítulo, aula, tópico…"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setDraft(null);
                }}
                className="zk-refs-input"
              />
              <NeonButton variant="hot" type="submit" disabled={busy}>
                GRAVAR
              </NeonButton>
            </form>
          )}
          <div className="flex flex-wrap gap-2">
            <NeonButton className="zk-refs-toggle" aria-pressed={on} disabled={busy} onClick={() => void toggleStudy()}>
              {on ? '● ESTUDANDO' : '○ ESTUDAR'}
            </NeonButton>
            <NeonButton onClick={() => void actions.focus(id)}>ABRIR NO FOCO</NeonButton>
            {mine?.url && (
              <a className="zk-btn inline-flex items-center" href={mine.url} target="_blank" rel="noopener noreferrer">
                FONTE ↗
              </a>
            )}
          </div>
          {error && (
            <p role="alert" className="m-0 text-zk-amber">
              {error}
            </p>
          )}
        </div>
        <div className="zk-refs-parts">
          <h2 className="zk-refs-h">// PARTES · {parts.length}</h2>
          {parts.length === 0 && <p className="zk-refs-empty">Nenhuma referência dentro desta.</p>}
          {parts.map((p, i) => {
            const inner = shelf.children.get(p)?.length ?? 0;
            return (
              <div key={p} className="flex gap-1">
                <button type="button" className="zk-refs-item zk-refs-part" data-here={i === here || undefined} onClick={() => (inner ? onPick(p) : void actions.focus(p))}>
                  <span className="min-w-0 flex-1 break-words">{refs.get(p)?.title.trim() || 'Sem título'}</span>
                  {i === here ? <span className="flex-none">◄ PAREI AQUI</span> : inner > 0 && <span className="flex-none text-zk-dim">{inner === 1 ? '1 parte' : `${inner} partes`}</span>}
                </button>
                {inner === 0 && (
                  <button type="button" className="zk-refs-item zk-refs-more" aria-label={`Ver ${refs.get(p)?.title ?? ''} aqui`} title="Ver aqui" onClick={() => onPick(p)}>
                    ►
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </section>
      <aside aria-label="Nasceram daqui" className="zk-refs-born">
        <h2 className="zk-refs-h">// NASCERAM DAQUI · {born.length}</h2>
        {born.length === 0 && <p className="zk-refs-empty">Nenhuma nota cita esta referência ou as partes dela ainda.</p>}
        {born.map(({ z, ref }) => (
          <button key={z.id} type="button" className="zk-refs-item flex-col !items-start !gap-0" onClick={() => void actions.focus(z.id)}>
            <span>{z.title.trim() || 'Sem título'}</span>
            <span className="zk-refs-from">de {nameOf(ref)}</span>
          </button>
        ))}
      </aside>
    </>
  );
}
