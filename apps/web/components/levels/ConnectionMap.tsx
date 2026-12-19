'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLevelsStore } from '../../store/useLevelsStore';
import { useZettelStore } from '../../store/useZettelStore';
import { NeonButton } from '../zkos';
import { DEFAULT_ACCENT, useLevelsEnv } from './LevelsContext';
import { useReadingScale, zkFont } from '../../lib/readingFontSize';
import { allSlice, boundsOf, clampScale, computeSlice, fitView, type View } from './mapSlice';
import { useAgentActivityStore } from '../../store/useAgentActivityStore';
import { descendantChain } from '@zettelkasten/core';

const HOT = '#ff2bd6';
const CHAIN = '#19f2ff';
/** Fora da cadeia durante o hover: apagado, sem brilho. */
const DIM_ALPHA = 0.16;
/** Teto de rótulos forçados da cadeia (mais próximos do cursor primeiro). */
const CHAIN_LABEL_MAX = 80;
const TREE_EDGE = 'rgba(130,190,215,0.42)';
/** Ligações fora da árvore: visíveis de leve, acesas no hover. */
const CROSS_EDGE = 'rgba(130,190,215,0.13)';
const DRAG_PX = 4;
/** Acima disso, sem brilho por bolinha (shadowBlur é caro em canvas 2D). */
const GLOW_MAX = 400;
/** Duração do anel de destaque no resultado da pesquisa. */
const PULSE_MS = 1500;
const MAX_RESULTS = 8;
const fold = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

interface Cluster {
  color: string;
  title: string;
  x: number;
  y: number;
}

/**
 * Nível 3 · Mapa: bolinhas, manchas de cluster e linhas (sem cards). Desenha
 * todos os zettels visíveis. Canvas 2D, redesenho sob demanda.
 */
/** Anel dos nós alterados agora pelo agente. */
const AGENT_RING = '#7df9ff';

export function ConnectionMap({ onSelect }: { onSelect: (id: string) => void }) {
  const { data, isMobile } = useLevelsEnv();
  const focusId = useLevelsStore((s) => s.focusId);
  const consulted = useLevelsStore((s) => s.consulted);
  const rules = useZettelStore((s) => s.graphNodeColors);

  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sizeRef = useRef({ w: 0, h: 0 });
  const viewRef = useRef<View>({ cx: 0, cy: 0, scale: 0.2 });
  const hoverRef = useRef(-1);
  /** Cadeia de filhos do nó sob o mouse; null = sem hover (desenho normal). */
  const chainRef = useRef<{ nodes: Set<number>; edges: [number, number][]; order: number[] } | null>(null);
  const pulseRef = useRef(-1);
  /** Nós que o agente acabou de mexer (tempo real): anel extra. */
  const agentRef = useRef<Set<number>>(new Set());
  const pulseTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const rafRef = useRef(0);
  const fontRef = useRef('monospace');
  // A−/A+ (spec reading-font-size): só o texto dos rótulos escala; nós e posições não.
  const readScale = useReadingScale() / 100;
  const readScaleRef = useRef(readScale);
  readScaleRef.current = readScale;
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [query, setQuery] = useState('');
  const [sel, setSel] = useState(0);

  const focusIdx = focusId ? data.indexById.get(focusId) : undefined;

  const seeds = useMemo(() => {
    const s: number[] = [];
    if (focusIdx !== undefined) s.push(focusIdx);
    for (const id of consulted) {
      const i = data.indexById.get(id);
      if (i !== undefined && !s.includes(i)) s.push(i);
    }
    return s;
  }, [data, focusIdx, consulted]);

  const slice = useMemo(() => allSlice(data), [data]);
  // Vizinhança do foco: só enquadra a câmera (botão FOCO).
  const focusSlice = useMemo(() => computeSlice(data, seeds), [data, seeds]);

  // Nome de cada cluster = título do zettel-raiz da regra de cor; fica no centro das bolinhas da cor.
  const clusters = useMemo<Cluster[]>(() => {
    const groups = new Map<string, { sx: number; sy: number; n: number; minY: number }>();
    for (const i of slice.list) {
      const c = data.nebula[i];
      if (!c) continue;
      const g = groups.get(c) ?? { sx: 0, sy: 0, n: 0, minY: Infinity };
      g.sx += data.xs[i];
      g.sy += data.ys[i];
      g.n++;
      g.minY = Math.min(g.minY, data.ys[i]);
      groups.set(c, g);
    }
    return [...groups.entries()].map(([color, g]) => ({
      color,
      title: rules.find((r) => r.color === color)?.zettelTitle ?? 'cluster',
      x: g.sx / g.n,
      y: g.minY,
    }));
  }, [data, slice, rules]);

  // Pesquisa: só zettels que aparecem no mapa; título/tag, sem caixa nem acento.
  const results = useMemo(() => {
    const q = fold(query.trim());
    if (!q) return [];
    const hits: { i: number; starts: boolean }[] = [];
    for (const i of slice.list) {
      const m = data.metas[i];
      const title = fold(m.title);
      const starts = title.startsWith(q);
      if (starts || title.includes(q) || m.tags.some((t) => fold(t).includes(q))) hits.push({ i, starts });
    }
    hits.sort((a, b) => Number(b.starts) - Number(a.starts) || data.degree[b.i] - data.degree[a.i]);
    return hits.slice(0, MAX_RESULTS).map((h) => h.i);
  }, [query, data, slice]);

  const edges = useMemo(() => {
    const tree: [number, number][] = [];
    const cross: [number, number][] = [];
    for (const i of slice.list) {
      for (const j of data.adjacency[i]) {
        if (j <= i || !slice.mask[j]) continue;
        (data.parent[i] === j || data.parent[j] === i ? tree : cross).push([i, j]);
      }
    }
    return { tree, cross };
  }, [data, slice]);

  // Rótulos: foco e os mais ligados (a colisão é resolvida ao desenhar).
  const labelOrder = useMemo(() => {
    const first = focusIdx !== undefined && slice.mask[focusIdx] ? [focusIdx] : [];
    const others = [...slice.list].sort((a, b) => data.degree[b] - data.degree[a]).filter((i) => !first.includes(i));
    return { first, others };
  }, [data, slice, focusIdx]);

  const stateRef = useRef({ data, slice, focusSlice, edges, clusters, labelOrder, focusIdx, isMobile });
  stateRef.current = { data, slice, focusSlice, edges, clusters, labelOrder, focusIdx, isMobile };

  const draw = useCallback(() => {
    rafRef.current = 0;
    const canvas = canvasRef.current;
    const { w, h } = sizeRef.current;
    if (!canvas || w === 0 || h === 0) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const { data: d, slice: sl, edges: ed, clusters: cl, labelOrder: lo, focusIdx: fi } = stateRef.current;
    const chain = chainRef.current;
    const dimmed = (i: number) => chain !== null && !chain.nodes.has(i);
    const v = viewRef.current;
    const px = (x: number) => (x - v.cx) * v.scale + w / 2;
    const py = (y: number) => (y - v.cy) * v.scale + h / 2;
    const inView = (x: number, y: number, pad = 60) => x > -pad && x < w + pad && y > -pad && y < h + pad;

    // Manchas dos clusters.
    for (const i of sl.list) {
      const col = d.nebula[i];
      if (!col) continue;
      const x = px(d.xs[i]);
      const y = py(d.ys[i]);
      if (!inView(x, y, 140)) continue;
      const g = ctx.createRadialGradient(x, y, 0, x, y, 120);
      g.addColorStop(0, hexAlpha(col, dimmed(i) ? 0.04 : 0.22));
      g.addColorStop(1, hexAlpha(col, 0));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, 120, 0, Math.PI * 2);
      ctx.fill();
    }

    // Linhas da árvore e cruzadas (apagadas durante o hover) e, por cima, as destacadas.
    ctx.lineCap = 'round';
    ctx.save();
    ctx.globalAlpha = chain ? DIM_ALPHA : 1;
    ctx.lineWidth = 1.2;
    for (const [list, style] of [[ed.cross, CROSS_EDGE], [ed.tree, TREE_EDGE]] as const) {
      ctx.strokeStyle = style;
      ctx.beginPath();
      for (const [a, b] of list) {
        ctx.moveTo(px(d.xs[a]), py(d.ys[a]));
        ctx.lineTo(px(d.xs[b]), py(d.ys[b]));
      }
      ctx.stroke();
    }
    ctx.restore();
    if (chain) {
      ctx.save();
      ctx.strokeStyle = CHAIN;
      ctx.shadowColor = CHAIN;
      ctx.shadowBlur = 8;
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      for (const [a, b] of chain.edges) {
        ctx.moveTo(px(d.xs[a]), py(d.ys[a]));
        ctx.lineTo(px(d.xs[b]), py(d.ys[b]));
      }
      ctx.stroke();
      ctx.restore();
    }

    // Bolinhas.
    const glow = sl.list.length <= GLOW_MAX;
    for (const i of sl.list) {
      const x = px(d.xs[i]);
      const y = py(d.ys[i]);
      if (!inView(x, y)) continue;
      const col = d.nebula[i] ?? DEFAULT_ACCENT;
      const isFocus = i === fi;
      const base = 5 + Math.min(Math.sqrt(d.descendants[i]), 9);
      const r = isFocus ? Math.max(11, base) : base;
      const faded = dimmed(i);
      ctx.save();
      if (faded) ctx.globalAlpha = DIM_ALPHA;
      else if (glow || isFocus || chain) {
        ctx.shadowColor = col;
        ctx.shadowBlur = isFocus ? 18 : 10;
      }
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      ctx.save();
      if (faded) ctx.globalAlpha = DIM_ALPHA;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(x, y, Math.max(1.5, r * 0.32), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      if (faded) continue;
      const ring = (color: string, extra: number, width: number) => {
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        ctx.beginPath();
        ctx.arc(x, y, r + extra, 0, Math.PI * 2);
        ctx.stroke();
      };
      if (isFocus) ring(HOT, 4, 2.5);
      if (i === hoverRef.current) ring(CHAIN, 9, 1.5);
      if (i === pulseRef.current) ring('#ffffff', 12, 2);
      if (agentRef.current.has(i)) ring(AGENT_RING, 15, 2.5);
    }

    // Nomes de cluster.
    ctx.textAlign = 'center';
    const k = readScaleRef.current;
    ctx.font = `${26 * k}px ${fontRef.current}`;
    for (const c of cl) {
      const x = px(c.x);
      const y = py(c.y) - 36;
      if (!inView(x, y, 100)) continue;
      ctx.save();
      ctx.shadowColor = c.color;
      ctx.shadowBlur = 10;
      ctx.fillStyle = c.color;
      ctx.globalAlpha = chain ? 0.2 : 0.85;
      ctx.fillText(`// ${c.title.toUpperCase()}`, x, y);
      ctx.restore();
    }

    // Rótulos das bolinhas, com colisão simples.
    const placed: { x: number; y: number; w: number; h: number }[] = [];
    const tryLabel = (i: number, force: boolean) => {
      const x = px(d.xs[i]);
      const y = py(d.ys[i]);
      if (!inView(x, y, 20)) return;
      const text = d.metas[i].title.trim() || 'Sem título';
      const isFocus = i === fi;
      const fs = (isFocus ? 22 : 18) * k;
      ctx.font = `${fs}px ${fontRef.current}`;
      const tw = Math.min(150 * k, ctx.measureText(text).width);
      // Abaixo da bolinha, afastado na proporção do texto (a 100% = posição de sempre).
      const box = { x: x - tw / 2, y: y + 14 * k, w: tw, h: 16 * k };
      if (!force && placed.some((p) => box.x < p.x + p.w && box.x + box.w > p.x && box.y < p.y + p.h && box.y + box.h > p.y)) return;
      placed.push(box);
      ctx.fillStyle = isFocus ? '#ff7be9' : chain ? '#ffffff' : '#cfe9ee';
      ctx.shadowColor = '#04060b';
      ctx.shadowBlur = 4;
      ctx.fillText(text.length > 22 ? `${text.slice(0, 21)}…` : text, x, y + 28 * k);
      ctx.shadowBlur = 0;
    };
    if (chain) {
      // Hover: só os nomes da cadeia, forçados (sem colisão), o nó sob o cursor primeiro.
      for (const i of chain.order) tryLabel(i, true);
      ctx.textAlign = 'start';
      return;
    }
    for (const i of lo.first) tryLabel(i, true);
    let shown = 0;
    if (v.scale >= 0.06) {
      for (const i of lo.others) {
        if (shown >= 28) break;
        const before = placed.length;
        tryLabel(i, false);
        if (placed.length > before) shown++;
      }
    }
    ctx.textAlign = 'start';
  }, []);

  const schedule = useCallback(() => {
    if (!rafRef.current) rafRef.current = requestAnimationFrame(draw);
  }, [draw]);

  // Mudou o tamanho do texto: redesenha os rótulos.
  useEffect(() => {
    schedule();
  }, [readScale, schedule]);

  // Fonte do tema (VT323 vem de uma variável do next/font).
  useEffect(() => {
    const fam = getComputedStyle(document.documentElement).getPropertyValue('--font-vt323').trim();
    fontRef.current = fam || 'monospace';
    void document.fonts?.ready.then(schedule);
  }, [schedule]);

  // Tamanho do canvas.
  useEffect(() => {
    const el = wrapRef.current;
    const canvas = canvasRef.current;
    if (!el || !canvas) return;
    const apply = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.max(1, Math.round(w * dpr));
      canvas.height = Math.max(1, Math.round(h * dpr));
      sizeRef.current = { w, h };
      setSize({ w, h });
      schedule();
    };
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(el);
    return () => ro.disconnect();
  }, [schedule]);

  // Enquadra o recorte quando o foco muda (ou quando os dados chegam); consultar não reenquadra.
  const fitSlice = useCallback(() => {
    const { w, h } = sizeRef.current;
    const { data: d, focusSlice: fs } = stateRef.current;
    viewRef.current = fitView(boundsOf(d, fs.list), w, h);
    schedule();
  }, [schedule]);
  useEffect(() => {
    if (size.w > 0 && data.ready) fitSlice();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusId, data.ready, size.w > 0]);

  const fitAll = useCallback(() => {
    const { w, h } = sizeRef.current;
    const b = stateRef.current.data.bbox;
    viewRef.current = fitView(b ? { minX: b.minX, minY: b.minY, maxX: b.maxX, maxY: b.maxY } : null, w, h, 40);
    schedule();
  }, [schedule]);

  useEffect(() => {
    // Dados novos: os índices da cadeia em hover podem não valer mais.
    hoverRef.current = -1;
    chainRef.current = null;
    schedule();
  }, [data, slice, focusSlice, edges, clusters, labelOrder, focusIdx, schedule]);

  const zoomAt = useCallback(
    (factor: number, ax: number, ay: number) => {
      const v = viewRef.current;
      const { w, h } = sizeRef.current;
      const next = clampScale(v.scale * factor);
      // Mantém o ponto sob (ax, ay) parado.
      const wx = (ax - w / 2) / v.scale + v.cx;
      const wy = (ay - h / 2) / v.scale + v.cy;
      viewRef.current = { scale: next, cx: wx - (ax - w / 2) / next, cy: wy - (ay - h / 2) / next };
      schedule();
    },
    [schedule],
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

  // Centraliza no zettel pesquisado mantendo o zoom; não troca foco nem consulta.
  const centerOn = useCallback(
    (idx: number) => {
      const { data: d } = stateRef.current;
      viewRef.current = { ...viewRef.current, cx: d.xs[idx], cy: d.ys[idx] };
      pulseRef.current = idx;
      clearTimeout(pulseTimer.current);
      pulseTimer.current = setTimeout(() => {
        pulseRef.current = -1;
        schedule();
      }, PULSE_MS);
      schedule();
    },
    [schedule],
  );
  useEffect(() => () => clearTimeout(pulseTimer.current), []);

  const agentActive = useAgentActivityStore((st) => st.active);
  useEffect(() => {
    const set = new Set<number>();
    for (const id of Object.keys(agentActive)) {
      const i = data.indexById.get(id);
      if (i !== undefined) set.add(i);
    }
    agentRef.current = set;
    schedule();
  }, [agentActive, data, schedule]);

  const pick = (idx: number) => {
    centerOn(idx);
    setQuery('');
    setSel(0);
  };

  const hitAt = useCallback((x: number, y: number): number => {
    const { data: d, slice: sl, isMobile: mob } = stateRef.current;
    const { w, h } = sizeRef.current;
    const v = viewRef.current;
    const radius = mob ? 22 : 14;
    let best = -1;
    let bestD = radius * radius;
    for (const i of sl.list) {
      const dx = (d.xs[i] - v.cx) * v.scale + w / 2 - x;
      const dy = (d.ys[i] - v.cy) * v.scale + h / 2 - y;
      const dist = dx * dx + dy * dy;
      if (dist <= bestD) {
        bestD = dist;
        best = i;
      }
    }
    return best;
  }, []);

  // Destaque do nó sob o mouse: filhos até 2 níveis (links comuns), caminho até a raiz e cruzadas; calculado só ao trocar de nó.
  const buildChain = useCallback((start: number) => {
    const { data: d } = stateRef.current;
    const r = descendantChain(d.children, start);
    const nodes = new Set(r.nodes);
    const edges: [number, number][] = [...r.edges];
    // Caminho até a raiz da árvore.
    for (let i = start; d.parent[i] >= 0; i = d.parent[i]) {
      edges.push([i, d.parent[i]]);
      nodes.add(d.parent[i]);
    }
    // Ligações cruzadas do próprio nó (inclui quem o cita).
    for (const j of d.adjacency[start]) {
      if (d.parent[start] === j || d.parent[j] === start) continue;
      edges.push([start, j]);
      nodes.add(j);
    }
    const near = (i: number) => (d.xs[i] - d.xs[start]) ** 2 + (d.ys[i] - d.ys[start]) ** 2;
    const order = [...nodes].sort((a, b) => (a === start ? -1 : b === start ? 1 : near(a) - near(b))).slice(0, CHAIN_LABEL_MAX);
    return { nodes, edges, order };
  }, []);

  const dragRef = useRef<{ x: number; y: number; moved: boolean; id: number } | null>(null);
  // Ponteiros ativos (pinça com 2 dedos); `pinchRef` vale até o último dedo sair.
  const pointersRef = useRef(new Map<number, { x: number; y: number }>());
  const pinchRef = useRef(false);

  const pos = (e: React.PointerEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  return (
    <div ref={wrapRef} className="zk-radar relative h-full w-full overflow-hidden">
      <canvas
        ref={canvasRef}
        role="img"
        aria-label="Mapa de conexões entre zettels. Use as conexões do foco ou as abas da mesa para navegar pelo teclado."
        className="absolute inset-0 h-full w-full"
        style={{ touchAction: 'none', cursor: hoverRef.current >= 0 ? 'pointer' : 'grab' }}
        onPointerDown={(e) => {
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
            const i = hitAt(p.x, p.y);
            if (i !== hoverRef.current) {
              hoverRef.current = i;
              chainRef.current = i >= 0 ? buildChain(i) : null;
              (e.currentTarget as HTMLElement).style.cursor = i >= 0 ? 'pointer' : 'grab';
              schedule();
            }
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
          const i = hitAt(p.x, p.y);
          if (i >= 0) onSelect(stateRef.current.data.ids[i]);
        }}
        onPointerCancel={(e) => {
          pointersRef.current.delete(e.pointerId);
          if (pointersRef.current.size === 0) pinchRef.current = false;
          dragRef.current = null;
        }}
        onPointerLeave={() => {
          if (hoverRef.current !== -1) {
            hoverRef.current = -1;
            chainRef.current = null;
            schedule();
          }
        }}
      />
      <div className="absolute left-2 top-2 z-10 w-[min(260px,45%)]">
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
              pick(results[Math.min(sel, results.length - 1)]);
            } else if (e.key === 'Escape' && query) {
              e.preventDefault();
              setQuery('');
            }
          }}
          className="zk-display w-full border border-zk-line bg-zk-panel px-2 text-[length:calc(19px*var(--zk-read-scale,1))] text-zk-text"
          style={{ minHeight: isMobile ? 44 : 36 }}
        />
        {query.trim() && (
          <ul className="m-0 mt-1 list-none border border-zk-line bg-zk-panel p-0" role="listbox">
            {results.length === 0 && <li className="zk-display px-2 py-1 text-[length:calc(19px*var(--zk-read-scale,1))] text-zk-dim">&gt; nenhum resultado</li>}
            {results.map((i, n) => (
              <li key={data.ids[i]} role="option" aria-selected={n === sel}>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => pick(i)}
                  className="zk-display block w-full truncate px-2 text-left text-[length:calc(19px*var(--zk-read-scale,1))]"
                  style={{
                    minHeight: isMobile ? 44 : 30,
                    background: n === sel ? '#19f2ff' : 'transparent',
                    color: n === sel ? '#04060b' : '#cfe9ee',
                  }}
                >
                  {data.metas[i].title.trim() || 'Sem título'}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="absolute right-2 top-2 flex gap-2">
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
        <NeonButton onClick={fitSlice} style={{ minHeight: 36, padding: '0 10px', fontSize: zkFont(18) }}>
          FOCO
        </NeonButton>
        <NeonButton onClick={fitAll} style={{ minHeight: 36, padding: '0 10px', fontSize: zkFont(18) }}>
          VER TUDO
        </NeonButton>
      </div>
      <div className="zk-display pointer-events-none absolute bottom-2 left-3 text-[length:calc(19px*var(--zk-read-scale,1))] text-zk-dim">
        {data.count === 0
          ? '> nenhum zettel ainda'
          : `> ${data.count} zettels · clique numa bolinha para abrir na mesa`}
      </div>
    </div>
  );
}

/** `#rrggbb` + alfa → `rgba()`. Cores fora desse formato passam como estão. */
function hexAlpha(hex: string, a: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
