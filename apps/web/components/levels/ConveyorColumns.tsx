'use client';

import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { boundariesFromUnits, clampOffset, cutAt, maxOffset, nextPage, prevPage, turnMark, type TurnMark } from '@zettelkasten/core';
import { MirrorStateProvider } from '../../lib/mirrorState';

/** Bloco do topo da esquerda e fração dentro dele: volta ao mesmo ponto depois de editar. */
export interface ConveyorAnchor {
  index: number;
  frac: number;
}

export interface ConveyorHandle {
  next: () => void;
  prev: () => void;
  anchor: () => ConveyorAnchor | null;
}

export interface PagerState {
  canPrev: boolean;
  canNext: boolean;
}

interface Props {
  /** Conteúdo; `primary` = cópia da esquerda (a única interativa). */
  render: (primary: boolean) => ReactNode;
  initialAnchor?: ConveyorAnchor | null;
  onPagerState?: (state: PagerState) => void;
  /** Classes de padding de cada janela. */
  padClass?: string;
  /**
   * Seletor do bloco que, se couber inteiro nas duas janelas a partir do topo
   * dele, abre já no topo da esquerda (Foco: a primeira cifra).
   */
  startAt?: string;
}

/**
 * Unidades indivisíveis: o corte nunca cai dentro delas. Texto dentro delas não
 * conta como linha (o par acorde+letra tem dois "textos" empilhados).
 */
const ATOMIC = [
  '[data-chords-sheet] > div',
  '[data-chords-bar]',
  'tr',
  'img',
  'svg',
  'canvas',
  'iframe',
  'video',
  'hr',
  'input',
  '[data-drawing]',
].join(',');

/** Blocos usados como âncora (filhos do MarkdownRenderer, que tem um div raiz). */
const ANCHOR_BLOCKS = '.zk-md > div > *';

/** Uma linha de rolagem pelas setas. */
const LINE_STEP = 40;

function isTypingTarget(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el?.closest) return false;
  return !!el.closest('input,textarea,select,[contenteditable=""],[contenteditable="true"],.ProseMirror');
}

/** Fronteiras de corte medidas na cópia da esquerda, em px a partir do topo do conteúdo. */
function measureBoundaries(root: HTMLElement): number[] {
  const rootTop = root.getBoundingClientRect().top;
  const total = root.offsetHeight;
  const units: [number, number][] = [];

  for (const el of Array.from(root.querySelectorAll<HTMLElement>(ATOMIC))) {
    const r = el.getBoundingClientRect();
    if (r.height > 0) units.push([r.top - rootTop, r.bottom - rootTop]);
  }

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!n.textContent?.trim()) continue;
    if (n.parentElement?.closest(ATOMIC)) continue;
    range.selectNodeContents(n);
    for (const r of Array.from(range.getClientRects())) {
      if (r.height > 0) units.push([r.top - rootTop, r.bottom - rootTop]);
    }
  }
  range.detach?.();
  return boundariesFromUnits(units, total);
}

/**
 * Esteira de duas colunas (change zkos-duas-colunas-esteira): duas janelas com
 * a altura da área sobre o mesmo conteúdo renderizado duas vezes. A esquerda
 * mostra `[s, corte)`, a direita começa no corte; rolar muda `s`, e o que está
 * no topo da direita sobe para o fim da esquerda. Sem rolagem nativa: o
 * deslocamento é um `transform` escrito direto no DOM.
 */
export const ConveyorColumns = forwardRef<ConveyorHandle, Props>(function ConveyorColumns(
  { render, initialAnchor, onPagerState, padClass = '', startAt },
  ref,
) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const clipRef = useRef<HTMLDivElement>(null);
  const contentARef = useRef<HTMLDivElement>(null);
  const clipBRef = useRef<HTMLDivElement>(null);
  const flashLRef = useRef<HTMLDivElement>(null);
  const flashRRef = useRef<HTMLDivElement>(null);
  const bandLRef = useRef<HTMLDivElement>(null);
  const bandRRef = useRef<HTMLDivElement>(null);
  const contentBRef = useRef<HTMLDivElement>(null);

  const sRef = useRef(0);
  const boundsRef = useRef<number[]>([]);
  const frameRef = useRef(0);
  const inertiaRef = useRef(0);
  const pagerRef = useRef<PagerState | null>(null);
  const anchorRef = useRef(initialAnchor ?? null);
  // Até a primeira rolagem/virada, cada medição pode reposicionar no `startAt`.
  const userMovedRef = useRef(false);
  const onPagerRef = useRef(onPagerState);
  onPagerRef.current = onPagerState;

  const height = () => viewportRef.current?.clientHeight ?? 0;

  /** Escreve as posições no DOM e avisa o estado dos botões de página. */
  const apply = useCallback(() => {
    const H = height();
    const b = boundsRef.current;
    const s = clampOffset(b, sRef.current, H);
    sRef.current = s;
    const c = H > 0 ? cutAt(b, s, H) : s;
    if (contentARef.current) contentARef.current.style.transform = `translate3d(0, ${-s}px, 0)`;
    if (clipRef.current) clipRef.current.style.height = `${Math.max(0, c - s)}px`;
    if (contentBRef.current) contentBRef.current.style.transform = `translate3d(0, ${-c}px, 0)`;
    // Pé da direita também sem meia linha: o que se vê no fim dela é o que a
    // próxima página leva ao começo da esquerda.
    const end = H > 0 ? cutAt(b, c, H) : c;
    if (clipBRef.current) clipBRef.current.style.height = `${Math.max(0, end - c)}px`;
    const state = { canPrev: s > 0.5, canNext: s < maxOffset(b, H) - 0.5 };
    const prev = pagerRef.current;
    if (!prev || prev.canPrev !== state.canPrev || prev.canNext !== state.canNext) {
      pagerRef.current = state;
      onPagerRef.current?.(state);
    }
  }, []);

  const schedule = useCallback(() => {
    if (frameRef.current) return;
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = 0;
      apply();
    });
  }, [apply]);

  const stopInertia = () => {
    if (inertiaRef.current) cancelAnimationFrame(inertiaRef.current);
    inertiaRef.current = 0;
  };

  const measure = useCallback(() => {
    const a = contentARef.current;
    if (!a) return;
    boundsRef.current = measureBoundaries(a);
    // Primeira medição depois de editar: volta ao bloco que estava no topo.
    const anchor = anchorRef.current;
    if (anchor) {
      anchorRef.current = null;
      const el = a.querySelectorAll<HTMLElement>(ANCHOR_BLOCKS)[anchor.index];
      if (el) {
        const top = el.getBoundingClientRect().top - a.getBoundingClientRect().top;
        sRef.current = top + anchor.frac * el.offsetHeight;
      } else sRef.current = Number.MAX_SAFE_INTEGER; // bloco sumiu: vai ao fim
      userMovedRef.current = true;
    } else if (startAt && !userMovedRef.current) {
      // Bloco curto (cifra): se cabe inteiro nas duas janelas a partir do topo
      // dele, abre ali — título e texto acima ficam fora da tela.
      const el = a.querySelector<HTMLElement>(startAt);
      const H = height();
      if (el && H > 0) {
        const aTop = a.getBoundingClientRect().top;
        const r = el.getBoundingClientRect();
        const top = r.top - aTop;
        const bottom = r.bottom - aTop;
        const b = boundsRef.current;
        const end = cutAt(b, cutAt(b, top, H), H);
        // Última fronteira dentro do bloco (a borda de baixo não é linha).
        const lastInside = b.filter((x) => x <= bottom + 1).pop() ?? bottom;
        sRef.current = end >= lastInside - 0.5 ? top : 0;
      }
    }
    apply();
  }, [apply, startAt]);

  const moveTo = useCallback(
    (s: number) => {
      userMovedRef.current = true;
      stopInertia();
      sRef.current = s;
      schedule();
    },
    [schedule],
  );

  // Realce das linhas repetidas na virada de página (change zkos-esteira-destaque-virada).
  const clearFlash = useCallback(() => {
    for (const r of [flashLRef, flashRRef, bandLRef, bandRRef]) r.current?.classList.remove('zk-flash-on');
  }, []);
  const flash = useCallback(
    (o: TurnMark | null) => {
      clearFlash();
      const el = o?.side === 'left' ? flashLRef.current : o ? flashRRef.current : null;
      if (!o || !el) return;
      // Linha de continuação: próxima = onde terminava a direita antiga;
      // anterior = onde começava a esquerda antiga (na coluna em que está agora).
      el.style.top = `${o.line}px`;
      // Setas na margem: ▼ no começo e ▲ no fim da faixa repetida.
      const band = o.side === 'left' ? bandLRef.current : bandRRef.current;
      if (band) {
        band.style.top = `${o.top}px`;
        band.style.height = `${o.bottom - o.top}px`;
        band.style.display = o.bottom - o.top < 1 ? 'none' : '';
      }
      void el.offsetWidth; // reinicia a animação
      el.classList.add('zk-flash-on');
      band?.classList.add('zk-flash-on');
    },
    [clearFlash],
  );

  const turn = useCallback(
    (page: typeof nextPage) => {
      const H = height();
      const b = boundsRef.current;
      const sOld = clampOffset(b, sRef.current, H);
      const sNew = page(b, sOld, H);
      userMovedRef.current = true;
      // Aplica já (sem esperar o frame) para o realce não piscar sobre a página velha.
      stopInertia();
      sRef.current = sNew;
      apply();
      flash(turnMark(b, sOld, sNew, H));
    },
    [apply, flash],
  );
  const next = useCallback(() => turn(nextPage), [turn]);
  const prev = useCallback(() => turn(prevPage), [turn]);

  useImperativeHandle(
    ref,
    () => ({
      next,
      prev,
      anchor: () => {
        const a = contentARef.current;
        if (!a) return null;
        const aTop = a.getBoundingClientRect().top;
        const blocks = Array.from(a.querySelectorAll<HTMLElement>(ANCHOR_BLOCKS));
        const s = sRef.current;
        for (let i = 0; i < blocks.length; i++) {
          const r = blocks[i].getBoundingClientRect();
          const top = r.top - aTop;
          if (top + r.height > s) return { index: i, frac: r.height > 0 ? Math.max(0, (s - top) / r.height) : 0 };
        }
        return null;
      },
    }),
    [next, prev],
  );

  // Medição: na montagem, quando a área ou o conteúdo mudam de tamanho
  // (imagens, diagramas, A−/A+) e quando o conteúdo muda (corpo novo, semitom).
  useLayoutEffect(() => {
    measure();
    const vp = viewportRef.current;
    const a = contentARef.current;
    if (!vp || !a) return;
    let pending = 0;
    const remeasure = () => {
      if (pending) return;
      pending = requestAnimationFrame(() => {
        pending = 0;
        measure();
      });
    };
    const ro = new ResizeObserver(remeasure);
    ro.observe(vp);
    ro.observe(a);
    const mo = new MutationObserver(remeasure);
    mo.observe(a, { childList: true, subtree: true, characterData: true });
    return () => {
      ro.disconnect();
      mo.disconnect();
      if (pending) cancelAnimationFrame(pending);
    };
  }, [measure]);

  useEffect(
    () => () => {
      if (frameRef.current) cancelAnimationFrame(frameRef.current);
      stopInertia();
    },
    [],
  );

  // Roda/trackpad: não passiva, para impedir a rolagem da página. Ctrl/⌘ = zoom do navegador.
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) return;
      e.preventDefault();
      stopInertia();
      clearFlash();
      userMovedRef.current = true;
      const unit = e.deltaMode === 1 ? 20 : e.deltaMode === 2 ? height() : 1;
      sRef.current += e.deltaY * unit;
      schedule();
    };
    vp.addEventListener('wheel', onWheel, { passive: false });
    return () => vp.removeEventListener('wheel', onWheel);
  }, [schedule, clearFlash]);

  // PageDown/PageUp de qualquer lugar fora de campo de texto (pedal de página).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key !== 'PageDown' && e.key !== 'PageUp') return;
      if (isTypingTarget(e.target)) return;
      e.preventDefault();
      if (e.key === 'PageDown') next();
      else prev();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [next, prev]);

  // Com a área focada: espaço, setas, Home/End.
  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.altKey || e.ctrlKey || e.metaKey || isTypingTarget(e.target)) return;
    if (e.target !== e.currentTarget && (e.target as HTMLElement).closest('a,button')) {
      if (e.key === ' ') return;
    }
    let handled = true;
    if (e.key === ' ') (e.shiftKey ? prev : next)();
    else if (e.key === 'ArrowDown') moveTo(sRef.current + LINE_STEP);
    else if (e.key === 'ArrowUp') moveTo(sRef.current - LINE_STEP);
    else if (e.key === 'Home') moveTo(0);
    else if (e.key === 'End') moveTo(Number.MAX_SAFE_INTEGER);
    else handled = false;
    if (handled && e.key !== ' ') clearFlash();
    if (handled) e.preventDefault();
  };

  // Arraste de toque/caneta com inércia. O mouse usa a roda (arrastar seleciona texto).
  const dragRef = useRef<{
    id: number;
    startY: number;
    startS: number;
    lastY: number;
    lastT: number;
    v: number;
    moving: boolean;
  } | null>(null);

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse') return;
    stopInertia();
    dragRef.current = {
      id: e.pointerId,
      startY: e.clientY,
      startS: sRef.current,
      lastY: e.clientY,
      lastT: e.timeStamp,
      v: 0,
      moving: false,
    };
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.id !== e.pointerId) return;
    const dy = d.startY - e.clientY;
    if (!d.moving) {
      if (Math.abs(dy) < 6) return;
      d.moving = true;
      userMovedRef.current = true;
      clearFlash();
      e.currentTarget.setPointerCapture(e.pointerId);
    }
    const dt = Math.max(1, e.timeStamp - d.lastT);
    const inst = (d.lastY - e.clientY) / dt;
    d.v = d.v * 0.6 + inst * 0.4;
    d.lastY = e.clientY;
    d.lastT = e.timeStamp;
    sRef.current = d.startS + dy;
    schedule();
  };

  const onPointerEnd = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.id !== e.pointerId) return;
    dragRef.current = null;
    if (!d.moving) return;
    // O clique que vem depois de um arraste não segue link nem aciona botão.
    const swallow = (ev: Event) => {
      ev.stopPropagation();
      ev.preventDefault();
    };
    window.addEventListener('click', swallow, { capture: true, once: true });
    // O `click` do toque pode chegar depois do pointerup; sem clique, o listener sai sozinho.
    setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 400);
    let v = e.timeStamp - d.lastT > 80 ? 0 : d.v;
    let last = performance.now();
    const step = (now: number) => {
      const dt = Math.min(50, now - last);
      last = now;
      sRef.current += v * dt;
      v *= Math.pow(0.95, dt / 16);
      apply();
      const H = height();
      const atEdge = sRef.current <= 0 || sRef.current >= maxOffset(boundsRef.current, H);
      if (Math.abs(v) < 0.02 || atEdge) {
        inertiaRef.current = 0;
        return;
      }
      inertiaRef.current = requestAnimationFrame(step);
    };
    if (Math.abs(v) >= 0.05) inertiaRef.current = requestAnimationFrame(step);
  };

  return (
    <MirrorStateProvider>
      <div
        ref={viewportRef}
        data-conveyor=""
        tabIndex={0}
        onKeyDown={onKeyDown}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        className="zk-conveyor relative flex min-h-0 flex-1 overflow-hidden outline-none"
      >
        <div className="zk-conveyor-win relative min-w-0 flex-1 overflow-hidden">
          <div ref={clipRef} className="absolute inset-x-0 top-0 overflow-hidden">
            <div ref={contentARef} className={`zk-conveyor-content ${padClass}`}>
              {render(true)}
            </div>
          </div>
          <div ref={flashLRef} className="zk-conveyor-flash" onAnimationEnd={clearFlash} aria-hidden="true" />
          <div ref={bandLRef} className="zk-conveyor-band" aria-hidden="true" />
        </div>
        <div className="zk-conveyor-rule flex-none" aria-hidden="true" />
        <div className="zk-conveyor-win relative min-w-0 flex-1 overflow-hidden" aria-hidden="true" inert>
          <div ref={clipBRef} className="absolute inset-x-0 top-0 overflow-hidden">
            <div ref={contentBRef} className={`zk-conveyor-content ${padClass}`}>
              {render(false)}
            </div>
          </div>
          <div ref={flashRRef} className="zk-conveyor-flash" onAnimationEnd={clearFlash} />
          <div ref={bandRRef} className="zk-conveyor-band" />
        </div>
      </div>
    </MirrorStateProvider>
  );
});
