'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { groupByMonth, inPeriod, monthAgo, parsePeriod, type ZettelMeta } from '@zettelkasten/core';
import { useZettelStore } from '../../store/useZettelStore';
import { typeInfoOf, useTypesStore, type ZettelTypeInfo } from '../../store/useTypesStore';
import { searchZettels } from '../../lib/searchZettels';
import { useZettelBody } from '../../hooks/useZettelBody';
import { MarkdownRenderer } from '../MarkdownRenderer';
import { TagChip } from './TagChip';
import type { RelatedItem } from '../../lib/related';

const DEBOUNCE_MS = 200;
const PREVIEW_DEBOUNCE_MS = 150;
/** Itens desenhados no início e a cada avanço da lista. */
const PAGE = 100;
/** Distância do fim (px / itens) que puxa a próxima página. */
const NEAR_END_PX = 600;
const NEAR_END_ITEMS = 20;

export interface SearchFilters {
  tags?: string[];
  /** Tipo do filtro (id). */
  typeId?: string;
  /** Nível do filtro: chave, '' = sem nível, ausente = qualquer. */
  levelKey?: string;
}

const PREVIEW_KEY = 'zettel_search_preview';

function savedPreview(): boolean {
  try {
    return localStorage.getItem(PREVIEW_KEY) === '1';
  } catch {
    return false;
  }
}

type Sort = 'created' | 'edited' | 'relevance';

const dayOf = (ms: number) => String(new Date(ms).getDate()).padStart(2, '0');
const fullDate = (ms: number) => new Date(ms).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });

/**
 * Busca do app, em modal. Sem texto, é a linha do tempo da base, por mês de
 * criação; digitar filtra. Mesma cadeia de busca do app (`searchZettels`);
 * filtros e ordenação são aplicados no cliente sobre o resultado. A prévia é
 * opcional e só existe no desktop: ela
 * carrega o corpo de um zettel por vez, com espera na troca de seleção — segurar
 * ↓ não carrega um corpo por tecla.
 */
export function SearchModal({
  initial,
  onClose,
  onOpen,
  onFocus,
  onTag,
  relatedOf,
  placeOf,
}: {
  initial: SearchFilters;
  onClose: () => void;
  onOpen: (id: string) => void;
  /** Tag da prévia: fecha a busca e liga o filtro de tag. */
  onTag?: (tag: string) => void;
  /** Relacionados do zettel da prévia (tags, 2º grau, proximidade). */
  relatedOf?: (id: string) => RelatedItem[];
  /** Onde cada nota mora no Mapa (ilha ou cluster). Ausente enquanto o Mapa carrega. */
  placeOf?: Map<string, { name: string; color: string }>;
  /** Ctrl+Enter: modo foco no resultado. */
  onFocus: (id: string) => void;
}) {
  const zettels = useZettelStore((s) => s.zettels);
  const links = useZettelStore((s) => s.links);
  const controller = useZettelStore((s) => s.controller);
  const excludedTags = useZettelStore((s) => s.graphExcludedTags);

  const [query, setQuery] = useState('');
  const { period, text } = useMemo(() => parsePeriod(query), [query]);
  const [found, setFound] = useState<ZettelMeta[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [tags, setTags] = useState<string[]>(initial.tags ?? []);
  const [orphansOnly, setOrphansOnly] = useState(false);
  const [inboxOnly, setInboxOnly] = useState(false);
  const [includeHidden, setIncludeHidden] = useState(false);
  const [sort, setSort] = useState<Sort>('created');
  const [typeId, setTypeId] = useState(initial.typeId ?? '');
  const [levelKey, setLevelKey] = useState<string | null>(initial.levelKey ?? null);
  const types = useTypesStore((s) => s.types);
  const typeById = useTypesStore((s) => s.typeById);
  const assignments = useTypesStore((s) => s.assignments);
  const [tagMenu, setTagMenu] = useState(false);
  const [selected, setSelected] = useState(0);
  const [limit, setLimit] = useState(PAGE);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [preview, setPreview] = useState(savedPreview);
  const togglePreview = () => {
    setPreview(!preview);
    try {
      localStorage.setItem(PREVIEW_KEY, preview ? '0' : '1');
    } catch {
      // localStorage indisponível — vale só nesta abertura
    }
  };
  // Já debounced pela troca de `previewId`; recalcula se o índice ou os links mudam.
  const related = useMemo(
    () => (previewId && relatedOf ? relatedOf(previewId) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [previewId, relatedOf, zettels, links],
  );

  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const genRef = useRef(0);
  /** A seleção veio do teclado: só ela rola a lista. */
  const byKeyRef = useRef(false);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  // Vizinhos (sem direção) por id — conexões, "avulso" e "Mora perto de". Fonte não conta.
  const neighbors = useMemo(() => {
    const m = new Map<string, Set<string>>();
    const add = (a: string, b: string) => {
      let s = m.get(a);
      if (!s) m.set(a, (s = new Set()));
      s.add(b);
    };
    for (const l of links) {
      if (l.sourceId === l.targetId || l.type === 'source-ref') continue;
      add(l.sourceId, l.targetId);
      add(l.targetId, l.sourceId);
    }
    return m;
  }, [links]);

  const byId = useMemo(() => new Map(zettels.map((z) => [z.id, z])), [zettels]);

  const allTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const z of zettels) for (const t of z.tags) counts.set(t, (counts.get(t) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [zettels]);

  // Busca com debounce; resposta fora de ordem é descartada pelo contador.
  useEffect(() => {
    if (!text) {
      genRef.current++;
      setFound(null);
      setLoading(false);
      return;
    }
    if (!controller) return;
    const gen = ++genRef.current;
    setLoading(true);
    const t = setTimeout(async () => {
      try {
        const res = await searchZettels(controller, text);
        if (genRef.current === gen) setFound(res);
      } catch {
        if (genRef.current === gen) setFound([]);
      } finally {
        if (genRef.current === gen) setLoading(false);
      }
    }, DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [text, controller]);

  const excluded = useMemo(() => new Set(excludedTags), [excludedTags]);
  const isHidden = (z: ZettelMeta) => z.tags.some((t) => excluded.has(t));

  // Sem texto não há relevância.
  const order: Sort = sort === 'relevance' && !text ? 'created' : sort;
  const dateOf = (z: ZettelMeta) => (order === 'edited' ? z.updatedAt : z.createdAt);

  const results = useMemo(() => {
    const list = (found ?? zettels).filter((z) => {
      if (period && !inPeriod(z.createdAt, period)) return false;
      if (!includeHidden && isHidden(z)) return false;
      if (tags.length && !tags.every((t) => z.tags.includes(t))) return false;
      if (inboxOnly && !z.tags.includes('inbox')) return false;
      if (orphansOnly && (neighbors.get(z.id)?.size ?? 0) > 0) return false;
      if (typeId) {
        const a = assignments.get(z.id);
        if (!a || a.typeId !== typeId) return false;
        if (levelKey !== null && (a.level ?? '') !== levelKey) return false;
      }
      return true;
    });
    return order === 'relevance' ? list : list.sort((a, b) => dateOf(b) - dateOf(a));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [found, zettels, period, tags, orphansOnly, inboxOnly, includeHidden, order, neighbors, excluded, typeId, levelKey, assignments]);

  /** Meses com o índice do primeiro item; relevância é um grupo só, sem cabeçalho. */
  const sections = useMemo(() => {
    if (order === 'relevance') return [{ key: 'all', ago: null, items: results, start: 0 }];
    let start = 0;
    return groupByMonth(results, dateOf).map((g) => {
      const section = { key: g.key, ago: monthAgo(g), items: g.items, start };
      start += g.items.length;
      return section;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [results, order]);

  // Consulta, filtro ou ordem nova recomeça do topo. Um sync em segundo plano, não.
  useEffect(() => {
    setSelected(0);
    setLimit(PAGE);
    listRef.current?.scrollTo({ top: 0 });
  }, [found, period, tags, orphansOnly, inboxOnly, includeHidden, order, typeId, levelKey]);

  const current = results[Math.min(selected, results.length - 1)];

  useEffect(() => {
    const id = preview ? (current?.id ?? null) : null;
    const t = setTimeout(() => setPreviewId(id), PREVIEW_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [current?.id, preview]);

  useEffect(() => {
    if (!byKeyRef.current) return;
    byKeyRef.current = false;
    listRef.current?.querySelector(`[data-index="${selected}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [selected]);

  const act = (z: ZettelMeta | undefined) => {
    if (z) onOpen(z.id);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (results.length === 0) return;
      const next = Math.min(results.length - 1, Math.max(0, selected + (e.key === 'ArrowDown' ? 1 : -1)));
      if (next === selected) return;
      byKeyRef.current = true;
      setSelected(next);
      if (next >= limit - NEAR_END_ITEMS) setLimit(limit + PAGE);
    } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      if (current) onFocus(current.id);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      act(current);
    }
  };

  const chip = (on: boolean) =>
    `rounded-lg border px-2.5 py-1 text-xs transition-colors ${
      on ? 'border-brand/60 bg-brand/20 text-[#e6e9f0]' : 'border-white/10 text-[#8b93a3] hover:bg-white/5'
    }`;

  const count = `${results.length} ${text || period ? 'resultado' : 'nota'}${results.length === 1 ? '' : 's'}`;
  const orderText = order === 'created' ? 'mais recente primeiro' : order === 'edited' ? 'editada há menos tempo primeiro' : 'mais relevante primeiro';

  return (
    <div className="flex h-full min-h-0 flex-col lg:h-[75vh]" onKeyDown={onKeyDown}>
      <div className="shrink-0 px-5 pt-3">
        <label htmlFor="zk-search" className="text-sm text-[#8b93a3]">Buscar por texto ou mês</label>
        <input
          id="zk-search"
          ref={inputRef}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="ex.: patterns ou 2025.10"
          autoComplete="off"
          className="mt-1.5 block min-h-[48px] w-full border border-brand/60 bg-[#0e121a] px-3.5 text-xl text-[#e6e9f0] outline-none placeholder:text-[#6f7787]"
        />
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-white/10 px-5 py-2.5">
        {tags.map((t) => (
          <button key={t} type="button" className={chip(true)} onClick={() => setTags((v) => v.filter((x) => x !== t))}>
            #{t} ×
          </button>
        ))}
        <div className="relative">
          <button type="button" className={chip(false)} onClick={() => setTagMenu((v) => !v)}>
            Tags ▾
          </button>
          {tagMenu && (
            <div className="absolute left-0 top-full z-10 mt-1 max-h-64 w-56 overflow-y-auto rounded-lg border border-white/10 bg-[#0e121a] p-1 shadow-2xl">
              {allTags.map(([t, n]) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => {
                    setTags((v) => (v.includes(t) ? v.filter((x) => x !== t) : [...v, t]));
                    setTagMenu(false);
                  }}
                  className="flex w-full items-center justify-between rounded px-2 py-1 text-left text-xs text-[#c9cfdb] hover:bg-white/5"
                >
                  <span>{tags.includes(t) ? '✓ ' : ''}#{t}</span>
                  <span className="text-[#6f7787]">{n}</span>
                </button>
              ))}
              {allTags.length === 0 && <p className="px-2 py-1 text-xs text-[#6f7787]">Nenhuma tag.</p>}
            </div>
          )}
        </div>
        {types.length > 0 && (
          <select
            aria-label="Tipo"
            value={typeId}
            onChange={(e) => {
              setTypeId(e.target.value);
              setLevelKey(null);
            }}
            className={`${chip(!!typeId)} bg-transparent`}
          >
            <option value="">Qualquer tipo</option>
            {types.map((t) => (
              <option key={t.id} value={t.id} className="bg-[#0e121a]">
                {t.icon} {t.name}
              </option>
            ))}
          </select>
        )}
        {typeId && (typeById.get(typeId)?.levels.length ?? 0) > 0 && (
          <select
            aria-label="Nível"
            value={levelKey ?? '__any'}
            onChange={(e) => setLevelKey(e.target.value === '__any' ? null : e.target.value)}
            className={`${chip(levelKey !== null)} bg-transparent`}
          >
            <option value="__any" className="bg-[#0e121a]">Qualquer nível</option>
            {typeById.get(typeId)!.levels.map((l) => (
              <option key={l.key} value={l.key} className="bg-[#0e121a]">
                {l.emoji ? `${l.emoji} ` : ''}{l.label}
              </option>
            ))}
            <option value="" className="bg-[#0e121a]">Sem nível</option>
          </select>
        )}
        {typeId && (
          <button
            type="button"
            className={chip(false)}
            onClick={() => {
              setTypeId('');
              setLevelKey(null);
            }}
          >
            limpar tipo ×
          </button>
        )}
        <button type="button" className={chip(orphansOnly)} onClick={() => setOrphansOnly((v) => !v)}>
          Avulsos
        </button>
        <button type="button" className={chip(inboxOnly)} onClick={() => setInboxOnly((v) => !v)}>
          Inbox
        </button>
        <button type="button" className={chip(includeHidden)} onClick={() => setIncludeHidden((v) => !v)}>
          Incluir ocultos
        </button>
        <button type="button" aria-pressed={preview} className={`${chip(preview)} ml-auto hidden lg:block`} onClick={togglePreview}>
          Prévia
        </button>
        <select
          aria-label="Ordem"
          value={order}
          onChange={(e) => setSort(e.target.value as Sort)}
          className={`${chip(false)} ml-auto bg-transparent lg:ml-0`}
        >
          <option value="created" className="bg-[#0e121a]">Criação</option>
          <option value="edited" className="bg-[#0e121a]">Edição</option>
          <option value="relevance" disabled={!text} className="bg-[#0e121a]">Relevância</option>
        </select>
      </div>

      <div className={`grid min-h-0 flex-1 grid-cols-1 ${preview ? 'lg:grid-cols-[26rem_minmax(0,1fr)]' : ''}`}>
        <div
          ref={listRef}
          onScroll={(e) => {
            const el = e.currentTarget;
            if (limit < results.length && el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_END_PX) setLimit(limit + PAGE);
          }}
          className={`min-h-0 overflow-y-auto overscroll-contain px-5 ${preview ? 'border-white/10 lg:border-r' : ''}`}
        >
          {results.length === 0 ? (
            <p className="px-5 py-10 text-center text-sm text-[#6f7787]">{loading ? 'Buscando…' : 'Nenhum resultado.'}</p>
          ) : (
            sections.map(
              (s) =>
                s.start < limit && (
                  <section
                    key={s.key}
                    className={`border-b border-white/10 pb-3 last:border-b-0 ${s.ago === null ? 'pt-3' : preview ? '' : 'lg:grid lg:grid-cols-[130px_minmax(0,1fr)] lg:gap-x-5 lg:pt-3'}`}
                  >
                    {s.ago !== null && (
                      <h3
                        className={`sticky top-0 z-[1] m-0 flex items-baseline gap-2 bg-[#0e121a] py-2 text-2xl font-normal leading-none text-[#e6e9f0] ${
                          preview ? '' : 'lg:top-3 lg:block lg:self-start lg:py-0'
                        }`}
                      >
                        {s.key}
                        <span className={`text-sm text-[#8b93a3] ${preview ? '' : 'lg:mt-1.5 lg:block'}`}>{s.ago}</span>
                      </h3>
                    )}
                    <div className={`grid min-w-0 grid-cols-1 gap-1 ${preview ? '' : 'lg:grid-cols-2 lg:gap-x-4'}`}>
                      {s.items.slice(0, limit - s.start).map((z, n) => {
                        const idx = s.start + n;
                        const place = placeOf?.get(z.id);
                        return (
                          <button
                            key={z.id}
                            type="button"
                            data-index={idx}
                            onMouseEnter={() => setSelected(idx)}
                            onClick={() => onOpen(z.id)}
                            className={`flex min-h-[44px] w-full min-w-0 scroll-mt-12 items-center gap-2.5 border px-2.5 py-1 text-left text-base leading-tight lg:min-h-0 ${
                              idx === selected ? 'border-brand bg-brand/20' : 'border-white/10 bg-[#0e121a]'
                            }`}
                          >
                            <span className="shrink-0 tabular-nums text-[#8b93a3]">{order === 'relevance' ? fullDate(z.createdAt) : dayOf(dateOf(z))}</span>
                            <span className="min-w-0 flex-1 truncate text-[#e6e9f0]">{z.title.trim() || 'Sem título'}</span>
                            {placeOf && (
                              <span className="max-w-[45%] shrink-0 truncate uppercase text-[#6f7787]" style={place && { color: place.color }}>
                                {place?.name ?? 'Sem cluster'}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </section>
                ),
            )
          )}
        </div>
        {preview && (
          <div className="hidden min-h-0 min-w-0 lg:block">
            {previewId && byId.get(previewId) ? (
              <Preview
                meta={byId.get(previewId)!}
                near={[...(neighbors.get(previewId) ?? [])].map((id) => byId.get(id)?.title).filter((t): t is string => !!t)}
                degree={neighbors.get(previewId)?.size ?? 0}
                hidden={isHidden(byId.get(previewId)!)}
                typeInfo={typeInfoOf({ typeById, assignments }, previewId)}
                onOpen={() => onOpen(previewId)}
                onTag={onTag}
                related={related}
                onRelated={onOpen}
              />
            ) : (
              <p className="px-6 py-10 text-center text-sm text-[#6f7787]">Nenhum zettel selecionado.</p>
            )}
          </div>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-4 border-t border-white/10 px-5 py-2 text-xs text-[#6f7787]">
        <span aria-live="polite" className="uppercase">{loading ? 'buscando…' : `${count} · ${orderText}`}</span>
        <span className="ml-auto hidden lg:inline">↑↓ navegar</span>
        <span className="hidden lg:inline">↵ abrir</span>
        <button type="button" onClick={onClose} className="hidden hover:text-[#c9cfdb] lg:inline">Fechar</button>
      </div>
    </div>
  );
}

function Badge({ children, tone }: { children: React.ReactNode; tone?: 'amber' }) {
  return (
    <span
      className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] ${
        tone === 'amber' ? 'bg-amber-300/10 text-amber-200' : 'bg-white/5 text-[#8b93a3]'
      }`}
    >
      {children}
    </span>
  );
}

function Preview({
  meta,
  near,
  degree,
  hidden,
  typeInfo,
  onOpen,
  onTag,
  related,
  onRelated,
}: {
  meta: ZettelMeta;
  near: string[];
  degree: number;
  hidden: boolean;
  typeInfo: ZettelTypeInfo | null;
  onOpen: () => void;
  onTag?: (tag: string) => void;
  related: RelatedItem[];
  onRelated?: (id: string) => void;
}) {
  const { body, status } = useZettelBody(meta.id);
  const nearText =
    near.length === 0 ? null : near.length <= 3 ? joinPt(near) : `${joinPt(near.slice(0, 3))} e mais ${near.length - 3}`;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center justify-between px-6 pt-4 text-xs uppercase tracking-wide text-[#6f7787]">
        Prévia
        <div className="flex gap-2 normal-case tracking-normal">
          <button type="button" onClick={onOpen} className="rounded-lg border border-white/10 px-3 py-1 text-[#c9cfdb] hover:bg-white/5">
            Abrir
          </button>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
        <h3 className="font-newsreader text-2xl font-medium text-[#f5f3ff]">{meta.title || 'Sem título'}</h3>
        <div className="mt-1 flex flex-wrap items-center gap-1.5">
          <Badge>{degree === 0 ? 'avulso' : `${degree} ${degree === 1 ? 'conexão' : 'conexões'}`}</Badge>
          {typeInfo && (
            <Badge>
              {typeInfo.type.icon} {typeInfo.type.name}
              {typeInfo.level ? ` · ${typeInfo.level.emoji ?? ''} ${typeInfo.level.label}` : ''}
            </Badge>
          )}
          {hidden && <Badge>oculto</Badge>}
        </div>
        {meta.tags.length > 0 && (
          <div className="mt-1 flex flex-wrap gap-1.5 text-xs text-brand-light">
            {meta.tags.map((t) => (
              <TagChip key={t} tag={t} label={`#${t}`} onTag={onTag} className="rounded-md px-1 py-0.5" />
            ))}
          </div>
        )}
        <div className="mt-4 text-sm">
          {status === 'loading' ? (
            <p className="text-[#6f7787]">Carregando…</p>
          ) : status === 'missing' ? (
            <p className="text-[#6f7787]">Conteúdo ainda não disponível neste aparelho.</p>
          ) : body.trim() ? (
            <MarkdownRenderer body={body} onLinkPress={() => {}} disableWikiLinks disableHeavyBlocks />
          ) : (
            <p className="italic text-[#6f7787]">Sem conteúdo.</p>
          )}
        </div>
        {related.length > 0 && (
          <div className="mt-6 border-t border-white/10 pt-3">
            <div className="text-xs uppercase tracking-wide text-[#6f7787]">Relacionados</div>
            <ul className="mt-2 flex flex-col gap-1">
              {related.map((r) => (
                <li key={r.id}>
                  <button
                    type="button"
                    onClick={() => onRelated?.(r.id)}
                    className="flex w-full items-baseline justify-between gap-3 rounded-lg px-2 py-1.5 text-left hover:bg-white/5"
                  >
                    <span className="min-w-0 truncate font-newsreader text-[15px] text-[#e6e9f0]">{r.title || 'Sem título'}</span>
                    <span className="shrink-0 text-[11px] text-[#8b93a3]">{r.reason}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        {nearText && <p className="mt-6 border-t border-white/10 pt-3 text-xs text-[#8b93a3]">Mora perto de {nearText}</p>}
      </div>
    </div>
  );
}

function joinPt(items: string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} e ${items[items.length - 1]}`;
}
