'use client';

import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import {
  linkNotes,
  normalizeTitle,
  type Codeflow,
  type CodeflowApp,
  type CodeflowBlock,
  type CodeflowColor,
  type CodeflowStep,
} from '@zettelkasten/core';
import { highlightTokens } from '../../lib/hljs';
import { useReadingScale } from '../../lib/readingFontSize';
import { MarkdownRenderer } from '../MarkdownRenderer';

/** Paleta escura dos tons que a skill usa no Mermaid (ciano, âmbar e magenta são do tema). */
const COLOR: Record<CodeflowColor, string> = {
  azul: '#60a5fa',
  verde: '#34d399',
  laranja: '#fb923c',
  violeta: '#a78bfa',
  rosa: '#f472b6',
  amarelo: '#e3dc6a',
  cinza: '#94a3b8',
};
/** Largura mínima por participante no diagrama, a 100% de texto; abaixo disso, lista. */
const MIN_COLUMN = 120;

type CodeBlock = Extract<CodeflowBlock, { kind: 'code' }>;
const colorVar = (color: string) => ({ '--flow-c': color }) as CSSProperties;

/** Código com realce, dividido em linhas: as que têm nota ganham letra e fundo. */
function CodeLines({ code, lang, marks }: { code: string; lang: string; marks: Map<number, string> }) {
  const rows = useMemo(() => {
    const tokens = highlightTokens(code, lang) ?? [];
    let offset = 0;
    return code.split('\n').map((line) => {
      const start = offset;
      const end = start + line.length;
      offset = end + 1;
      const parts: ReactNode[] = [];
      let at = start;
      for (const t of tokens) {
        if (t.to <= start || t.from >= end) continue;
        const from = Math.max(t.from, start);
        const to = Math.min(t.to, end);
        if (from > at) parts.push(code.slice(at, from));
        parts.push(
          <span key={from} className={t.className}>
            {code.slice(from, to)}
          </span>,
        );
        at = to;
      }
      if (at < end) parts.push(code.slice(at, end));
      return parts;
    });
  }, [code, lang]);
  return (
    <div className="zk-flow-code hljs" tabIndex={0} role="group" aria-label="Trecho de código">
      <div className="zk-flow-code-in">
        {rows.map((parts, i) => (
          <div key={i} className="zk-flow-line" data-marked={marks.has(i) || undefined}>
            <span className="zk-flow-letter">{marks.get(i) ?? ''}</span>
            <code>{parts.length > 0 ? parts : '\u200b'}</code>
          </div>
        ))}
      </div>
    </div>
  );
}

function Snippet({
  block,
  color,
  open,
  onToggle,
  onLinkPress,
}: {
  block: CodeBlock;
  color: string;
  open: boolean;
  onToggle: () => void;
  onLinkPress: (title: string) => void;
}) {
  const { origin } = block;
  const marks = useMemo(() => linkNotes(block.code, block.notes), [block.code, block.notes]);
  return (
    <div className="zk-flow-snippet" style={colorVar(color)}>
      <button type="button" className="zk-flow-snippet-head" aria-expanded={open} onClick={onToggle}>
        <span className="zk-flow-mark">{open ? '[-]' : '[+]'}</span>
        <span className="zk-flow-chip">{origin.app}</span>
        <span className="zk-flow-origin">
          {origin.repo} › {origin.file}
          {origin.symbol && (
            <>
              {' › '}
              <b>{origin.symbol}</b>
            </>
          )}
        </span>
      </button>
      {open && (
        <div className="zk-flow-snippet-body zk-md">
          <CodeLines code={block.code} lang={block.lang} marks={marks.lines} />
          {block.notes.length > 0 && (
            <ul className="zk-flow-notes">
              {block.notes.map((note, i) => (
                <li key={i}>
                  <span className="zk-flow-letter">{marks.notes[i] ?? '·'}</span>
                  <div className="min-w-0">
                    <MarkdownRenderer body={note} onLinkPress={onLinkPress} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Visão interativa de um fluxo de código (spec codeflow-view): lê a lógica
 * primeiro e abre passos e trechos no lugar. Só leitura; edita-se no TEXTO.
 */
export function CodeflowView({ flow, onLinkPress }: { flow: Codeflow; onLinkPress: (title: string) => void }) {
  const { apps, participants, steps } = flow;
  // Por número do passo e posição do trecho: sobrevive à atualização do corpo.
  const [openSteps, setOpenSteps] = useState<ReadonlySet<number>>(new Set());
  const [openCode, setOpenCode] = useState<ReadonlySet<string>>(new Set());

  const rootRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState<number | null>(null);
  const scale = useReadingScale() / 100;
  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const asList = width !== null && width < participants.length * MIN_COLUMN * scale;

  const { allSteps, allCode } = useMemo(() => {
    const s: number[] = [];
    const c: string[] = [];
    for (const step of steps) {
      if (step.parts.length > 0) s.push(step.n);
      step.parts.forEach((p, pi) =>
        p.blocks.forEach((b, bi) => {
          if (b.kind === 'code') c.push(`${step.n}/${p.id ?? pi}/${bi}`);
        }),
      );
    }
    return { allSteps: s, allCode: c };
  }, [steps]);

  // Colunas na ordem das aplicações no diagrama; cada grupo é um trecho contíguo.
  const groups = useMemo(() => {
    const out: { app: CodeflowApp; names: string[]; start: number }[] = [];
    participants.forEach((p, i) => {
      const last = out[out.length - 1];
      if (last && last.app === apps[p.app]) last.names.push(p.name);
      else out.push({ app: apps[p.app], names: [p.name], start: i });
    });
    return out;
  }, [apps, participants]);

  const col = 100 / participants.length;
  const mid = (i: number) => (i + 0.5) * col;
  const colorAt = (i: number) => COLOR[apps[participants[i].app].color];
  const colorOf = (name: string) => {
    const app = apps.find((a) => normalizeTitle(a.name) === normalizeTitle(name));
    return COLOR[app?.color ?? 'cinza'];
  };

  const stepsOpen = allSteps.filter((n) => openSteps.has(n)).length;
  const codeOpen = allCode.filter((k) => openCode.has(k)).length;
  const level =
    stepsOpen === 0 ? 1 : stepsOpen < allSteps.length ? 0 : codeOpen === 0 ? 2 : codeOpen === allCode.length ? 3 : 0;
  const levels: { label: string; steps: number[]; code: string[] }[] = [
    { label: '1 LÓGICA', steps: [], code: [] },
    { label: '2 PASSOS', steps: allSteps, code: [] },
    { label: '3 CÓDIGO', steps: allSteps, code: allCode },
  ];

  const toggleStep = (n: number) =>
    setOpenSteps((prev) => {
      const next = new Set(prev);
      if (!next.delete(n)) next.add(n);
      return next;
    });
  const toggleCode = (k: string) =>
    setOpenCode((prev) => {
      const next = new Set(prev);
      if (!next.delete(k)) next.add(k);
      return next;
    });

  const markdown = (text: string) => (
    <div className="zk-md">
      <MarkdownRenderer body={text} onLinkPress={onLinkPress} />
    </div>
  );

  const detail = (s: CodeflowStep) => (
    <div className="zk-flow-detail" id={`zk-flow-step-${s.n}`}>
      {s.title && <p className="zk-flow-step-title">{s.title}</p>}
      {s.parts.map((p, pi) => (
        <div key={p.id ?? `p${pi}`} className="zk-flow-part">
          {p.id && (
            <p className="zk-flow-part-title">
              <span className="zk-flow-mark">{p.id}</span> {p.title}
            </p>
          )}
          {p.blocks.map((b, bi) => {
            if (b.kind === 'md') return <div key={bi}>{markdown(b.text)}</div>;
            const k = `${s.n}/${p.id ?? pi}/${bi}`;
            return (
              <Snippet
                key={bi}
                block={b}
                color={colorOf(b.origin.app)}
                open={openCode.has(k)}
                onToggle={() => toggleCode(k)}
                onLinkPress={onLinkPress}
              />
            );
          })}
        </div>
      ))}
    </div>
  );

  // Seta: no diagrama, entre as colunas; na lista, "origem → destino" em etiquetas.
  const arrow = (s: CodeflowStep) => {
    const color = colorAt(s.from);
    if (asList) {
      return (
        <span className="zk-flow-row-list" style={colorVar(color)}>
          <span>{s.label}</span>
          <span className="zk-flow-route">
            <span className="zk-flow-chip">{participants[s.from].name}</span>
            <span aria-hidden="true">→</span>
            <span className="zk-flow-chip" style={colorVar(colorAt(s.to))}>
              {participants[s.to].name}
            </span>
            {s.contract && <span className="zk-flow-contract">{s.contract}</span>}
          </span>
        </span>
      );
    }
    const lo = mid(Math.min(s.from, s.to));
    const hi = mid(Math.max(s.from, s.to));
    const self = s.from === s.to;
    const dir = self ? 'self' : s.to > s.from ? 'right' : 'left';
    // Perto da borda direita o texto cresce para a esquerda, para não espremer.
    const place: CSSProperties =
      lo > 60
        ? { marginLeft: 'auto', marginRight: `calc(${100 - hi}% + 14px)`, maxWidth: `calc(${hi}% - 5rem)`, textAlign: 'right' }
        : { marginLeft: `calc(${lo}% + 14px)`, maxWidth: `calc(${100 - lo}% - 14px)` };
    return (
      <span className="zk-flow-row-diagram" style={colorVar(color)}>
        <span className="zk-flow-text" style={place}>
          {s.label}
        </span>
        <span
          className="zk-flow-arrow"
          data-dir={dir}
          aria-hidden="true"
          style={{ marginLeft: `${lo}%`, width: self ? 28 : `${hi - lo}%` }}
        />
        <span className="sr-only">
          de {participants[s.from].name} para {participants[s.to].name}
        </span>
        {s.contract && (
          <span className="zk-flow-text zk-flow-contract" style={place}>
            {s.contract}
          </span>
        )}
      </span>
    );
  };

  const appInfo = (a: CodeflowApp) => (
    <>
      <div className="zk-flow-app-name">{a.name}</div>
      <div className="zk-flow-app-repo">
        {a.repo && <span>{a.repo}</span>}
        <span className="zk-flow-contract">{a.unread ? 'código não lido' : a.commit ? `@ ${a.commit}` : ''}</span>
      </div>
    </>
  );

  return (
    <div ref={rootRef} className="zk-flow dark">
      {flow.summary && markdown(flow.summary)}
      <div role="group" aria-label="Nível de detalhe" className="zk-flow-levels">
        {levels.map((l, i) => (
          <button
            key={l.label}
            type="button"
            className="zk-btn"
            aria-pressed={level === i + 1}
            onClick={() => {
              setOpenSteps(new Set(l.steps));
              setOpenCode(new Set(l.code));
            }}
          >
            {l.label}
          </button>
        ))}
      </div>

      <div className="zk-flow-board">
        {!asList &&
          groups.map((g) => (
            <div
              key={`t${g.start}`}
              className="zk-flow-tint"
              aria-hidden="true"
              style={{ ...colorVar(COLOR[g.app.color]), left: `${g.start * col}%`, width: `${g.names.length * col}%` }}
            />
          ))}
        {!asList &&
          participants.map((_, i) => (
            <div key={`l${i}`} className="zk-flow-lifeline" aria-hidden="true" style={{ ...colorVar(colorAt(i)), left: `${mid(i)}%` }} />
          ))}

        <div className={asList ? 'zk-flow-apps-list' : 'zk-flow-apps'}>
          {groups.map((g) => (
            <div
              key={g.start}
              className="zk-flow-app"
              data-unread={g.app.unread || undefined}
              style={{ ...colorVar(COLOR[g.app.color]), width: asList ? undefined : `${g.names.length * col}%` }}
            >
              {appInfo(g.app)}
              {!asList && (
                <div className="zk-flow-people">
                  {g.names.map((n) => (
                    <span key={n}>{n}</span>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>

        <ol className="zk-flow-steps">
          {steps.map((s) => {
            const has = s.parts.length > 0;
            const open = has && openSteps.has(s.n);
            const inner = (
              <>
                <span className="zk-flow-mark zk-flow-num">
                  {has ? (open ? '[-]' : '[+]') : '\u00a0\u00a0\u00a0'} {s.n}
                </span>
                {arrow(s)}
              </>
            );
            return (
              <li key={s.n}>
                {has ? (
                  <button
                    type="button"
                    className="zk-flow-step"
                    style={colorVar(colorAt(s.from))}
                    data-list={asList || undefined}
                    aria-expanded={open}
                    onClick={() => toggleStep(s.n)}
                  >
                    {inner}
                  </button>
                ) : (
                  <div className="zk-flow-step" data-list={asList || undefined}>
                    {inner}
                  </div>
                )}
                {open && detail(s)}
              </li>
            );
          })}
        </ol>
      </div>

      {apps.some((a) => a.role) && (
        <ul className="zk-flow-roles">
          {apps.map((a) =>
            a.role ? (
              <li key={a.name} style={colorVar(COLOR[a.color])}>
                <span className="zk-flow-chip">{a.name}</span>
                <div className="min-w-0">{markdown(a.role)}</div>
              </li>
            ) : null,
          )}
        </ul>
      )}
      {flow.extra && markdown(flow.extra)}
      {flow.rest && <div className="zk-flow-rest">{markdown(flow.rest)}</div>}
    </div>
  );
}
