'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CLUSTER_SLUG, descendantChain, NO_CLUSTER, type ZettelMeta } from '@zettelkasten/core';
import { useLevelsStore } from '../../store/useLevelsStore';
import { useZettelStore } from '../../store/useZettelStore';
import { useTypesStore } from '../../store/useTypesStore';
import { useAtlasStore } from '../../store/useAtlasStore';
import { useAgentActivityStore } from '../../store/useAgentActivityStore';
import { assign, saveType } from '../../lib/typeSync';
import { useReadingScale, zkFont } from '../../lib/readingFontSize';
import { getSavedTwoColumns } from '../../lib/twoColumns';
import { NeonButton } from '../zkos';
import { useLevelsEnv } from './LevelsContext';
import { MapPanel } from './MapPanel';
import { createNote } from './newNote';
import { drawLife, drawMap, NO_LEVEL, UNSTUDIED, type LabelBox, type Lit, type MapPaint } from './mapDraw';
import { buildScene, buildTraffic, clampScale, fitView, type SceneIsland, type View } from './mapScene';

const DRAG_PX = 4;
/** Duração do anel de destaque. */
const PULSE_MS = 1500;
const MAX_RESULTS = 8;
/** Teto de nomes acesos (mais próximos do cursor primeiro). */
const LIT_LABELS = 80;
/** Sem nível e com corpo menor que isto (bytes) = ainda não estudado. */
const STUDIED_BYTES = 240;
/** Folga do território em volta do raio, no mundo. */
const COAST = 10;
const FRAME_MS = 33;
/** Deslize da câmera até uma cidade. */
const GLIDE_MS = 350;

const fold = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const EMPTY_SET = new Set<number>();
const REDUCED = '(prefers-reduced-motion: reduce)';

/**
 * Nível 3 · Mapa: um arquipélago por cluster. Duas camadas de canvas: o mapa,
 * redesenhado sob demanda, e o enfeite (janelas, carros, naves), animado só
 * com o mapa à vista.
 */
export function ConnectionMap({ onSelect }: { onSelect: (id: string) => void }) {
  const { data, isMobile } = useLevelsEnv();
  const focusId = useLevelsStore((s) => s.focusId);
  const activeId = useLevelsStore((s) => s.activeId);
  const level = useLevelsStore((s) => s.level);
  const zettels = useZettelStore((s) => s.zettels);
  const links = useZettelStore((s) => s.links);
  const rules = useZettelStore((s) => s.graphNodeColors);
  const types = useTypesStore((s) => s.types);
  const typeById = useTypesStore((s) => s.typeById);
  const assignments = useTypesStore((s) => s.assignments);
  const wanted = useAtlasStore((s) => s.tab);
  const setTab = useAtlasStore((s) => s.setTab);
  const target = useAtlasStore((s) => s.target);
  const hub = useAtlasStore((s) => s.hub);
  const panel = useAtlasStore((s) => s.panel);
  const setPanel = useAtlasStore((s) => s.setPanel);
  const trafficOn = useAtlasStore((s) => s.traffic);

  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const lifeRef = useRef<HTMLCanvasElement>(null);
  const sizeRef = useRef({ w: 0, h: 0 });
  const viewRef = useRef<View>({ cx: 0, cy: 0, scale: 0.5 });
  const hoverRef = useRef(-1);
  const chainRef = useRef<Lit | null>(null);
  const pulseRef = useRef<number | null>(null);
  const pulseTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const labelsRef = useRef<LabelBox[]>([]);
  const rafRef = useRef(0);
  const fontRef = useRef('monospace');
  const readScale = useReadingScale() / 100;
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [query, setQuery] = useState('');
  const [sel, setSel] = useState(0);
  const [clusterError, setClusterError] = useState<string | null>(null);

  const cluster = data.clusters.find((c) => c.id === wanted) ?? data.clusters[0];
  const tab = cluster?.id ?? null;
  const scene = useMemo(() => buildScene(cluster, links), [cluster, links]);
  const metaById = useMemo(() => new Map<string, ZettelMeta>(zettels.map((z) => [z.id, z])), [zettels]);
  const titleOf = useCallback((id: string) => metaById.get(id)?.title.trim() || 'Sem título', [metaById]);

  // Estado de estudo: posição do nível na escada do tipo.
  const states = useMemo(
    () =>
      Uint8Array.from(scene.ids, (id) => {
        const a = assignments.get(id);
        const ladder = a ? (typeById.get(a.typeId)?.levels ?? []) : [];
        const at = a?.level ? ladder.findIndex((l) => l.key === a.level) : -1;
        if (at >= 0) return ladder.length === 1 ? 3 : 1 + Math.round((at / (ladder.length - 1)) * 2);
        return (metaById.get(id)?.bodyLen ?? 0) < STUDIED_BYTES ? UNSTUDIED : NO_LEVEL;
      }),
    [scene, assignments, typeById, metaById],
  );

  // --- aba ---
  const focusTab = focusId ? data.tabOf.get(focusId) : undefined;
  useEffect(() => {
    if (data.ready && focusTab) setTab(focusTab);
  }, [focusId, focusTab, data.ready, setTab]);

  // --- hub note acesa ---
  const hubs = useMemo(() => {
    const out: { id: string; title: string; count: number; nodes: number[] }[] = [];
    for (const [id, a] of assignments) {
      if (typeById.get(a.typeId)?.slug !== 'hubnode' || !metaById.has(id)) continue;
      const nodes = new Set<number>();
      for (const l of links) {
        if (l.sourceId !== id || l.type === 'parent-ref') continue;
        const i = scene.indexById.get(l.targetId);
        if (i !== undefined) nodes.add(i);
      }
      if (nodes.size > 0) out.push({ id, title: titleOf(id), count: nodes.size, nodes: [...nodes] });
    }
    return out.sort((a, b) => a.title.localeCompare(b.title, 'pt-BR'));
  }, [assignments, typeById, metaById, links, scene, titleOf]);
  const hubLit = useMemo<Lit | null>(() => {
    const h = hubs.find((x) => x.id === hub);
    if (!h) return null;
    const self = scene.indexById.get(h.id);
    const nodes = new Set(self === undefined ? h.nodes : [self, ...h.nodes]);
    return { nodes, edges: [], order: [...nodes].slice(0, LIT_LABELS) };
  }, [hubs, hub, scene]);

  // --- agente ---
  const agentActive = useAgentActivityStore((s) => s.active);
  const agent = useMemo(() => {
    const ids = Object.keys(agentActive).flatMap((id) => scene.indexById.get(id) ?? []);
    return ids.length ? new Set(ids) : EMPTY_SET;
  }, [agentActive, scene]);

  const traffic = useMemo(() => buildTraffic(scene, (i) => states[i] >= 1 && states[i] <= 3), [scene, states]);

  const stateRef = useRef({ scene, states, titleOf, focusIdx: -1, hubLit, agent, readScale, isMobile, traffic });
  stateRef.current = {
    scene,
    states,
    titleOf,
    focusIdx: focusId ? (scene.indexById.get(focusId) ?? -1) : -1,
    hubLit,
    agent,
    readScale,
    isMobile,
    traffic,
  };

  // --- desenho ---
  const movingRef = useRef(false);
  const paintLife = useCallback((t: number) => {
    const canvas = lifeRef.current;
    const ctx = canvas?.getContext('2d');
    const { w, h } = sizeRef.current;
    if (!ctx || w === 0) return;
    const s = stateRef.current;
    const dimmed = chainRef.current !== null || s.hubLit !== null;
    const live = movingRef.current ? s.traffic : null;
    drawLife(ctx, viewRef.current, w, h, window.devicePixelRatio || 1, { scene: s.scene, states: s.states, traffic: live, dimmed }, t);
  }, []);

  const draw = useCallback(() => {
    rafRef.current = 0;
    const ctx = canvasRef.current?.getContext('2d');
    const { w, h } = sizeRef.current;
    if (!ctx || w === 0 || h === 0) return;
    const s = stateRef.current;
    const paint: MapPaint = {
      scene: s.scene,
      states: s.states,
      titleOf: (i) => s.titleOf(s.scene.ids[i]),
      focus: s.focusIdx,
      hover: hoverRef.current,
      pulse: pulseRef.current,
      agent: s.agent,
      lit: chainRef.current ?? s.hubLit,
      text: s.readScale,
      font: fontRef.current,
    };
    labelsRef.current = drawMap(ctx, viewRef.current, w, h, window.devicePixelRatio || 1, paint);
    paintLife(performance.now() / 1000);
  }, [paintLife]);

  const schedule = useCallback(() => {
    if (!rafRef.current) rafRef.current = requestAnimationFrame(draw);
  }, [draw]);

  useEffect(() => {
    // Cena nova: os índices do hover podem não valer mais.
    hoverRef.current = -1;
    chainRef.current = null;
    schedule();
  }, [scene, schedule]);
  useEffect(() => {
    schedule();
  }, [states, titleOf, focusId, hubLit, agent, readScale, schedule]);

  // Fonte do tema (IBM VGA vem de uma variável do next/font).
  useEffect(() => {
    const fam = getComputedStyle(document.documentElement).getPropertyValue('--font-terminal').trim();
    fontRef.current = fam ? `${fam}, monospace` : 'monospace';
    void document.fonts?.ready.then(schedule);
  }, [schedule]);

  // Tamanho dos canvas.
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const apply = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      const dpr = window.devicePixelRatio || 1;
      for (const c of [canvasRef.current, lifeRef.current]) {
        if (!c) continue;
        c.width = Math.max(1, Math.round(w * dpr));
        c.height = Math.max(1, Math.round(h * dpr));
      }
      sizeRef.current = { w, h };
      setSize({ w, h });
      schedule();
    };
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(el);
    return () => ro.disconnect();
  }, [schedule]);

  // Tráfego: só com o mapa à vista, a aba do navegador visível e movimento permitido.
  const visible = isMobile ? level === 'map' : level !== 'focus';
  useEffect(() => {
    if (!visible || !trafficOn) {
      movingRef.current = false;
      schedule();
      return;
    }
    const reduced = window.matchMedia(REDUCED);
    let raf = 0;
    let last = 0;
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      if (now - last < FRAME_MS) return;
      last = now;
      paintLife(now / 1000);
    };
    const sync = () => {
      cancelAnimationFrame(raf);
      movingRef.current = !document.hidden && !reduced.matches;
      if (movingRef.current) raf = requestAnimationFrame(tick);
      else schedule();
    };
    sync();
    document.addEventListener('visibilitychange', sync);
    reduced.addEventListener('change', sync);
    return () => {
      cancelAnimationFrame(raf);
      movingRef.current = false;
      document.removeEventListener('visibilitychange', sync);
      reduced.removeEventListener('change', sync);
    };
  }, [visible, trafficOn, paintLife, schedule]);

  // --- câmera ---
  const glideRef = useRef(0);
  const stopGlide = useCallback(() => cancelAnimationFrame(glideRef.current), []);
  useEffect(() => stopGlide, [stopGlide]);
  const glide = useCallback(
    (to: View) => {
      stopGlide();
      if (window.matchMedia(REDUCED).matches) {
        viewRef.current = to;
        schedule();
        return;
      }
      const from = viewRef.current;
      const start = performance.now();
      const step = (now: number) => {
        const t = Math.min(1, Math.max(0, (now - start) / GLIDE_MS));
        const e = 1 - (1 - t) ** 3;
        const mix = (a: number, b: number) => (t === 1 ? b : a + (b - a) * e);
        viewRef.current = { cx: mix(from.cx, to.cx), cy: mix(from.cy, to.cy), scale: mix(from.scale, to.scale) };
        schedule();
        if (t < 1) glideRef.current = requestAnimationFrame(step);
      };
      glideRef.current = requestAnimationFrame(step);
    },
    [schedule, stopGlide],
  );

  const fitAll = useCallback(() => {
    stopGlide();
    const { w, h } = sizeRef.current;
    viewRef.current = fitView(stateRef.current.scene.bbox, w, h);
    schedule();
  }, [schedule, stopGlide]);

  // Aba nova, ou as ilhas dela acabaram de aparecer: enquadra tudo.
  const filled = scene.ids.length > 0 && size.w > 0;
  useEffect(() => {
    if (filled) fitAll();
  }, [tab, filled, fitAll]);

  const flash = useCallback(
    (what: number) => {
      pulseRef.current = what;
      clearTimeout(pulseTimer.current);
      pulseTimer.current = setTimeout(() => {
        pulseRef.current = null;
        schedule();
      }, PULSE_MS);
      schedule();
    },
    [schedule],
  );
  useEffect(() => () => clearTimeout(pulseTimer.current), []);

  // Pedido de câmera (busca, FOCO, "Ver de perto"): depois do enquadramento da aba, para vencer dele.
  useEffect(() => {
    if (!target || !filled || data.tabOf.get(target.id) !== tab) return;
    const i = scene.indexById.get(target.id);
    if (i !== undefined) {
      glide({ cx: scene.xs[i], cy: scene.ys[i], scale: clampScale(target.scale) });
      flash(i);
    } else {
      const k = scene.islands.findIndex((x) => x.view.root === target.id);
      // Cidade que ainda está nascendo: espera a próxima cena.
      if (k < 0) return;
      const { label } = scene.islands[k];
      glide({ cx: label.x, cy: label.y, scale: clampScale(target.scale) });
      flash(~k);
    }
    useAtlasStore.getState().clearTarget();
  }, [target, filled, tab, scene, data, flash, glide]);

  /** Leva a câmera a um zettel, trocando de aba se preciso. */
  const goTo = (id: string, scale: number) => {
    const t = data.tabOf.get(id);
    if (!t) return;
    setTab(t);
    if (t === id) fitAll();
    else useAtlasStore.getState().aim(id, scale);
  };

  // Trocou o zettel ativo da Mesa: a câmera vai até ele, no mesmo zoom. Troca de
  // foco não conta: ela já escolhe a aba.
  const followRef = useRef({ focusId, activeId });
  useEffect(() => {
    const last = followRef.current;
    followRef.current = { focusId, activeId };
    if (activeId && activeId !== last.activeId && focusId === last.focusId) goTo(activeId, viewRef.current.scale);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusId, activeId]);

  const fitFocus = () => {
    if (!focusId) return;
    const { w, h } = sizeRef.current;
    goTo(focusId, Math.min(1.5, Math.min(w, h) / 340));
  };

  const fitIsland = (i: SceneIsland) => {
    stopGlide();
    const { w, h } = sizeRef.current;
    const box = { minX: i.x + i.geo.x, minY: Math.min(i.y + i.geo.y, i.label.y - 40), maxX: i.x + i.geo.x + i.geo.w, maxY: i.y + i.geo.y + i.geo.h };
    viewRef.current = fitView(box, w, h, 16, 1.6);
    schedule();
    if (isMobile) setPanel(false);
  };

  const zoomAt = useCallback(
    (factor: number, ax: number, ay: number) => {
      stopGlide();
      const v = viewRef.current;
      const { w, h } = sizeRef.current;
      const next = clampScale(v.scale * factor);
      // Mantém o ponto sob (ax, ay) parado.
      const wx = (ax - w / 2) / v.scale + v.cx;
      const wy = (ay - h / 2) / v.scale + v.cy;
      viewRef.current = { scale: next, cx: wx - (ax - w / 2) / next, cy: wy - (ay - h / 2) / next };
      schedule();
    },
    [schedule, stopGlide],
  );

  // Roda: zoom no cursor (listener não passivo para impedir a rolagem da página).
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      zoomAt(Math.exp(-Math.max(-120, Math.min(120, e.deltaY)) * 0.0015), e.clientX - r.left, e.clientY - r.top);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomAt]);

  // --- busca: todas as abas, por título e tag ---
  const results = useMemo(() => {
    const q = fold(query.trim());
    if (!q) return [];
    const hits: { id: string; title: string; starts: boolean }[] = [];
    for (const z of zettels) {
      if (!data.tabOf.has(z.id)) continue;
      const title = fold(z.title);
      const starts = title.startsWith(q);
      if (starts || title.includes(q) || z.tags.some((t) => fold(t).includes(q))) hits.push({ id: z.id, title: titleOf(z.id), starts });
    }
    hits.sort((a, b) => Number(b.starts) - Number(a.starts) || a.title.length - b.title.length);
    return hits.slice(0, MAX_RESULTS);
  }, [query, zettels, data, titleOf]);

  const pick = (id: string) => {
    goTo(id, viewRef.current.scale);
    setQuery('');
    setSel(0);
  };

  // --- ponteiro ---
  const labelAt = (x: number, y: number) =>
    labelsRef.current.find((b) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h)?.root ?? null;

  /** Cidade cujo território contém o ponto (no toque, com folga até 44 px). */
  const hitAt = (x: number, y: number): number => {
    const { scene: s, isMobile: mob } = stateRef.current;
    const { w, h } = sizeRef.current;
    const v = viewRef.current;
    const wx = (x - w / 2) / v.scale + v.cx;
    const wy = (y - h / 2) / v.scale + v.cy;
    let best = -1;
    let score = Infinity;
    for (let i = 0; i < s.ids.length; i++) {
      const d = Math.hypot(s.xs[i] - wx, s.ys[i] - wy);
      const reach = Math.max(s.rs[i] + COAST, mob ? 22 / v.scale : 0);
      if (d <= reach && d - s.rs[i] < score) {
        score = d - s.rs[i];
        best = i;
      }
    }
    return best;
  };

  // Destaque sob o mouse: filhos até 2 níveis, caminho até a raiz da ilha e ligações diretas.
  const buildChain = (start: number): Lit => {
    const { scene: s } = stateRef.current;
    const r = descendantChain(s.children, start);
    const nodes = new Set(r.nodes);
    const edges: [number, number][] = [...r.edges];
    for (let i = start; s.parent[i] >= 0; i = s.parent[i]) {
      edges.push([i, s.parent[i]]);
      nodes.add(s.parent[i]);
    }
    for (const j of s.near[start]) {
      edges.push([start, j]);
      nodes.add(j);
    }
    const far = (i: number) => (s.xs[i] - s.xs[start]) ** 2 + (s.ys[i] - s.ys[start]) ** 2;
    return { nodes, edges, order: [...nodes].sort((a, b) => far(a) - far(b)).slice(0, LIT_LABELS) };
  };

  const setHover = (i: number) => {
    if (i === hoverRef.current) return;
    hoverRef.current = i;
    chainRef.current = i >= 0 ? buildChain(i) : null;
    schedule();
  };

  const dragRef = useRef<{ x: number; y: number; moved: boolean; id: number } | null>(null);
  // Ponteiros ativos (pinça com 2 dedos); `pinchRef` vale até o último dedo sair.
  const pointersRef = useRef(new Map<number, { x: number; y: number }>());
  const pinchRef = useRef(false);

  const pos = (e: React.PointerEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  // --- novo cluster ---
  /** Id do tipo cluster; cria o tipo na primeira vez. */
  const ensureClusterType = async (): Promise<string> => {
    const existing = types.find((t) => t.slug === CLUSTER_SLUG);
    if (existing) return existing.id;
    const res = await saveType({
      name: 'Cluster',
      icon: '🗺️',
      color: '#a78bfa',
      template: '',
      protectedSections: [],
      levels: [],
      countsProgress: false,
    });
    if (!res.ok) throw new Error(res.errors[0]);
    // As raízes das regras de cor já valiam como cluster: ganham o tipo.
    for (const r of rules) {
      if (metaById.has(r.zettelId) && !useTypesStore.getState().assignments.has(r.zettelId)) await assign(r.zettelId, res.type.id);
    }
    return res.type.id;
  };
  const creatingRef = useRef(false);
  /** Cria a nota do cluster e a abre no Foco, com o cursor no título. */
  const createCluster = async () => {
    if (creatingRef.current) return;
    creatingRef.current = true;
    setClusterError(null);
    try {
      await createNote({ explicitEdit: isMobile || getSavedTwoColumns(), typeId: await ensureClusterType() });
    } catch (err) {
      console.error('[mapa]', err);
      setClusterError(`não foi possível criar o cluster${err instanceof Error && err.message ? `: ${err.message}` : ''}`);
    } finally {
      creatingRef.current = false;
    }
  };

  const text = 'text-[length:calc(19px*var(--zk-read-scale,1))]';
  const small = { minHeight: 36, padding: '0 10px', fontSize: zkFont(18) };
  const status = !data.ready
    ? '> carregando o mapa…'
    : !cluster
      ? '> nenhum zettel ainda'
      : scene.ids.length === 0
        ? cluster.total > 0
          ? '> desenhando as ilhas…'
          : '> cluster ainda sem trilhas nem notas'
        : `> ${scene.ids.length} cidades · clique para abrir na mesa${cluster.omitted ? ` · ${cluster.omitted} notas antigas fora do mapa` : ''}`;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div role="tablist" aria-label="Clusters" className="zk-hscroll flex flex-none overflow-x-auto border-b border-zk-line bg-zk-panel">
        {data.clusters.map((c) => {
          const on = c.id === tab;
          const color = c.color ?? '#7fb0c0';
          return (
            <button
              key={c.id}
              type="button"
              role="tab"
              aria-selected={on}
              title={on && c.id !== NO_CLUSTER ? 'Abrir a nota do cluster' : undefined}
              onClick={() => {
                if (!on) setTab(c.id);
                else if (c.id !== NO_CLUSTER) onSelect(c.id);
              }}
              className={`zk-display flex-none border-0 border-r border-solid border-zk-line px-3 ${text}`}
              style={{ minHeight: isMobile ? 44 : 34, background: on ? color : 'transparent', color: on ? '#04060b' : color }}
            >
              {c.title}
            </button>
          );
        })}
        {data.ready && (
          <button
            type="button"
            onClick={() => void createCluster()}
            className={`zk-display flex-none border-0 px-3 ${text}`}
            style={{ minHeight: isMobile ? 44 : 34, background: 'transparent', color: '#ffb000' }}
          >
            + novo cluster
          </button>
        )}
      </div>
      <div ref={wrapRef} className="zk-radar relative min-h-0 w-full flex-1 overflow-hidden">
        <canvas
          ref={canvasRef}
          role="img"
          aria-label="Mapa do cluster: cada ilha é uma trilha e cada cidade é um zettel. Use a busca, o painel de ilhas ou as abas da mesa para navegar pelo teclado."
          className="absolute inset-0 h-full w-full"
          style={{ touchAction: 'none', cursor: 'grab' }}
          onPointerDown={(e) => {
            stopGlide();
            const p = pos(e);
            pointersRef.current.set(e.pointerId, p);
            if (pointersRef.current.size >= 2) {
              // Pinça: cancela toque/arraste de 1 dedo e segue só com zoom/pan.
              dragRef.current = null;
              pinchRef.current = true;
              for (const id of pointersRef.current.keys()) e.currentTarget.setPointerCapture(id);
              return;
            }
            dragRef.current = { x: p.x, y: p.y, moved: false, id: e.pointerId };
          }}
          onPointerMove={(e) => {
            const p = pos(e);
            if (pointersRef.current.has(e.pointerId)) {
              const pts = pointersRef.current;
              if (pinchRef.current && pts.size === 2) {
                const [a0, b0] = [...pts.values()];
                const before = { d: Math.hypot(a0.x - b0.x, a0.y - b0.y), x: (a0.x + b0.x) / 2, y: (a0.y + b0.y) / 2 };
                pts.set(e.pointerId, p);
                const [a1, b1] = [...pts.values()];
                const cx = (a1.x + b1.x) / 2;
                const cy = (a1.y + b1.y) / 2;
                const dist = Math.hypot(a1.x - b1.x, a1.y - b1.y);
                const v = viewRef.current;
                viewRef.current = { ...v, cx: v.cx - (cx - before.x) / v.scale, cy: v.cy - (cy - before.y) / v.scale };
                if (before.d > 0 && dist > 0) zoomAt(dist / before.d, cx, cy);
                else schedule();
                return;
              }
              pts.set(e.pointerId, p);
              if (pinchRef.current) return;
            }
            const d = dragRef.current;
            if (d && d.id === e.pointerId) {
              const dx = p.x - d.x;
              const dy = p.y - d.y;
              if (!d.moved && Math.hypot(dx, dy) > DRAG_PX) {
                d.moved = true;
                e.currentTarget.setPointerCapture(e.pointerId);
              }
              if (d.moved) {
                const v = viewRef.current;
                viewRef.current = { ...v, cx: v.cx - dx / v.scale, cy: v.cy - dy / v.scale };
                d.x = p.x;
                d.y = p.y;
                schedule();
                return;
              }
            }
            if (e.pointerType === 'mouse') {
              const label = labelAt(p.x, p.y);
              const i = label ? -1 : hitAt(p.x, p.y);
              e.currentTarget.style.cursor = label || i >= 0 ? 'pointer' : 'grab';
              setHover(i);
            }
          }}
          onPointerUp={(e) => {
            pointersRef.current.delete(e.pointerId);
            if (pinchRef.current) {
              if (pointersRef.current.size === 0) pinchRef.current = false;
              dragRef.current = null;
              return;
            }
            const d = dragRef.current;
            dragRef.current = null;
            if (!d || d.moved) return;
            const p = pos(e);
            const label = labelAt(p.x, p.y);
            const i = label ? -1 : hitAt(p.x, p.y);
            if (label) onSelect(label);
            else if (i >= 0) onSelect(stateRef.current.scene.ids[i]);
          }}
          onPointerCancel={(e) => {
            pointersRef.current.delete(e.pointerId);
            if (pointersRef.current.size === 0) pinchRef.current = false;
            dragRef.current = null;
          }}
          onPointerLeave={() => setHover(-1)}
        />
        <canvas ref={lifeRef} aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full" />
        <div className="absolute left-2 top-2 z-20 w-[min(240px,38%)]">
          <input
            type="search"
            value={query}
            placeholder="> buscar no mapa"
            aria-label="Buscar zettel no mapa"
            onChange={(e) => {
              setQuery(e.target.value);
              setSel(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown' && results.length) {
                e.preventDefault();
                setSel((s) => (s + 1) % results.length);
              } else if (e.key === 'ArrowUp' && results.length) {
                e.preventDefault();
                setSel((s) => (s - 1 + results.length) % results.length);
              } else if (e.key === 'Enter' && results.length) {
                e.preventDefault();
                pick(results[Math.min(sel, results.length - 1)].id);
              } else if (e.key === 'Escape' && query) {
                e.preventDefault();
                setQuery('');
              }
            }}
            className={`zk-display w-full border border-zk-line bg-zk-panel px-2 text-zk-text ${text}`}
            style={{ minHeight: isMobile ? 44 : 36 }}
          />
          {query.trim() && (
            <ul className="m-0 mt-1 list-none border border-zk-line bg-zk-panel p-0" role="listbox">
              {results.length === 0 && <li className={`zk-display px-2 py-1 text-zk-dim ${text}`}>&gt; nenhum resultado</li>}
              {results.map((r, n) => (
                <li key={r.id} role="option" aria-selected={n === sel}>
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => pick(r.id)}
                    className={`zk-display block w-full truncate px-2 text-left ${text}`}
                    style={{
                      minHeight: isMobile ? 44 : 30,
                      background: n === sel ? '#19f2ff' : 'transparent',
                      color: n === sel ? '#04060b' : '#cfe9ee',
                    }}
                  >
                    {r.title}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="absolute right-2 top-2 z-10 flex max-w-[60%] flex-wrap justify-end gap-2">
          {!isMobile && (
            <>
              <NeonButton aria-label="Aproximar" onClick={() => zoomAt(1.4, size.w / 2, size.h / 2)} style={{ minHeight: 36, padding: '0 12px' }}>
                +
              </NeonButton>
              <NeonButton aria-label="Afastar" onClick={() => zoomAt(1 / 1.4, size.w / 2, size.h / 2)} style={{ minHeight: 36, padding: '0 12px' }}>
                −
              </NeonButton>
            </>
          )}
          <NeonButton onClick={fitFocus} disabled={!focusTab} style={small}>
            FOCO
          </NeonButton>
          <NeonButton onClick={fitAll} style={small}>
            VER TUDO
          </NeonButton>
          <NeonButton onClick={() => setPanel(!panel)} aria-expanded={panel} style={small}>
            ILHAS
          </NeonButton>
        </div>
        {panel && <MapPanel scene={scene} hubs={hubs} isMobile={isMobile} onIsland={fitIsland} />}
        <div className={`zk-display pointer-events-none absolute bottom-2 left-3 max-w-[70%] text-zk-dim ${text}`}>
          {clusterError ? `> ${clusterError}` : status}
        </div>
      </div>
    </div>
  );
}
