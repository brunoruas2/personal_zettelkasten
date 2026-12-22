import { hash2 } from '@zettelkasten/core';
import type { Scene, SceneIsland, Traffic, View } from './mapScene';

/** Estado de estudo de uma cidade. */
export const UNSTUDIED = 0;
export const STARTED = 1;
export const TESTING = 2;
export const MASTERED = 3;
export const NO_LEVEL = 4;

const HOT = '#ff2bd6';
const LINK = '#19f2ff';
/** Anel dos zettels alterados agora pelo agente. */
const AGENT = '#7df9ff';
const WINDOW = '#fff6c9';
const DIM = 0.2;
/** Prédios por estado. */
const TOWERS = [0, 2, 4, 6, 1];

const mixes = new Map<string, string>();

/** Cor da ilha sobre a terra escura, em `t` de 0 a 1. */
export function tint(color: string, t: number): string {
  const key = `${color}${t}`;
  let out = mixes.get(key);
  if (!out) {
    const base = [10, 26, 34];
    const n = parseInt(color.slice(1), 16);
    const rgb = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c, i) => Math.round(base[i] + (c - base[i]) * t));
    out = `rgb(${rgb.join(',')})`;
    mixes.set(key, out);
  }
  return out;
}

/** Preenchimento e contorno do território. */
export function cityPaint(state: number, color: string): { fill: string; stroke: string } {
  if (state === UNSTUDIED) return { fill: '#0a141d', stroke: '#255a69' };
  if (state === NO_LEVEL) return { fill: '#22333f', stroke: '#6b98a6' };
  return { fill: tint(color, state === MASTERED ? 1 : state === TESTING ? 0.5 : 0.24), stroke: color };
}

/** Cidades acesas (hover ou hub note); o resto do mapa apaga. */
export interface Lit {
  nodes: Set<number>;
  edges: [number, number][];
  /** Ordem dos nomes, já com o teto aplicado. */
  order: number[];
}

/** Retângulo do nome de uma ilha, em px de tela. */
export interface LabelBox {
  root: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface MapPaint {
  scene: Scene;
  states: Uint8Array;
  titleOf: (city: number) => string;
  focus: number;
  hover: number;
  /** Cidade (ou `~ilha`) do anel de destaque; `null` = nenhum. */
  pulse: number | null;
  agent: Set<number>;
  lit: Lit | null;
  /** A−/A+ do app. */
  text: number;
  font: string;
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, Math.max(1, n - 1))}…` : s);

/** Começo do título em até duas linhas de `chars` letras. */
function wrap(title: string, chars: number): string[] {
  if (title.length <= chars) return [title];
  const cut = title.lastIndexOf(' ', chars);
  if (cut < chars * 0.4) return [clip(title, chars)];
  return [title.slice(0, cut), clip(title.slice(cut + 1), chars)];
}

/** Prédios de uma cidade no mundo: [x, y, largura, altura]. */
function towers(scene: Scene, i: number, count: number): [number, number, number, number][] {
  const u = Math.min(1.5, scene.rs[i] / 30);
  const w = 6 * u;
  const gap = 2 * u;
  const x0 = scene.xs[i] - (count * w + (count - 1) * gap) / 2;
  const base = scene.ys[i] + 1 * u;
  return Array.from({ length: count }, (_, k) => {
    const h = (8 + hash2(i + 1, k, 11) * 13) * u;
    return [x0 + k * (w + gap), base - h, w, h];
  });
}

const inView = (i: SceneIsland, v: View, w: number, h: number) => {
  const hw = w / 2 / v.scale;
  const hh = h / 2 / v.scale;
  return (
    i.x + i.geo.x < v.cx + hw && i.x + i.geo.x + i.geo.w > v.cx - hw && i.y + i.geo.y < v.cy + hh && i.y + i.geo.y + i.geo.h > v.cy - hh
  );
};

function toWorld(ctx: CanvasRenderingContext2D, v: View, w: number, h: number, dpr: number, x = 0, y = 0): void {
  const s = v.scale * dpr;
  ctx.setTransform(s, 0, 0, s, (w / 2 - (v.cx - x) * v.scale) * dpr, (h / 2 - (v.cy - y) * v.scale) * dpr);
}

/** Mar, ilhas, cidades, estradas e nomes. Devolve os nomes de ilha clicáveis. */
export function drawMap(ctx: CanvasRenderingContext2D, v: View, w: number, h: number, dpr: number, p: MapPaint): LabelBox[] {
  const { scene, states, lit, text: k } = p;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  /** Traço no mundo, com mínimo em px de tela. */
  const thick = (world: number, min: number) => Math.max(world, min / v.scale);
  const shown = scene.islands.filter((i) => inView(i, v, w, h));

  for (const i of shown) {
    toWorld(ctx, v, w, h, dpr, i.x, i.y);
    ctx.strokeStyle = '#0e2a35';
    ctx.lineWidth = thick(1.2, 0.8);
    ctx.stroke(i.paths.deep);
    ctx.fillStyle = '#06131b';
    ctx.fill(i.paths.shallow);
    ctx.strokeStyle = '#16414f';
    ctx.stroke(i.paths.shallow);
  }
  for (const i of shown) {
    const { color, cities } = i.view;
    toWorld(ctx, v, w, h, dpr, i.x, i.y);
    ctx.globalAlpha = lit ? 0.05 : 0.18;
    ctx.strokeStyle = color;
    ctx.lineWidth = 11;
    ctx.stroke(i.paths.land);
    ctx.globalAlpha = lit ? 0.45 : 1;
    ctx.fillStyle = '#0a1a22';
    ctx.fill(i.paths.land);
    ctx.lineWidth = thick(2.4, 1.2);
    ctx.stroke(i.paths.land);
    ctx.lineWidth = thick(1.2, 0.6);
    cities.forEach((_, c) => {
      const n = i.first + c;
      const paint = cityPaint(states[n], color);
      ctx.globalAlpha = lit && !lit.nodes.has(n) ? DIM : 1;
      ctx.fillStyle = paint.fill;
      ctx.fill(i.paths.cells[c]);
      ctx.strokeStyle = paint.stroke;
      ctx.stroke(i.paths.cells[c]);
      if (n === p.hover || n === p.pulse) {
        ctx.fillStyle = 'rgba(255,255,255,0.22)';
        ctx.fill(i.paths.cells[c]);
      }
    });
    ctx.globalAlpha = lit ? 0.12 : 0.5;
    ctx.strokeStyle = '#cfe9ee';
    ctx.lineWidth = thick(1.6, 0.8);
    ctx.setLineDash([4, 4]);
    ctx.stroke(i.paths.roads);
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
  }

  // Prédios e anéis, no mundo sem deslocamento por ilha.
  toWorld(ctx, v, w, h, dpr);
  for (const i of shown) {
    i.view.cities.forEach((_, c) => {
      const n = i.first + c;
      if (scene.rs[n] * v.scale < 13) return;
      const count = TOWERS[states[n]];
      if (count === 0) return;
      ctx.globalAlpha = lit && !lit.nodes.has(n) ? DIM : 1;
      ctx.fillStyle = '#04060b';
      ctx.strokeStyle = states[n] === MASTERED ? '#04060b' : cityPaint(states[n], i.view.color).stroke;
      ctx.lineWidth = 1;
      for (const [x, y, tw, th] of towers(scene, n, count)) {
        ctx.fillRect(x, y, tw, th);
        ctx.strokeRect(x, y, tw, th);
      }
    });
  }
  ctx.globalAlpha = 1;
  const ring = (n: number, color: string, width: number) => {
    const i = scene.islands[scene.isle[n]];
    toWorld(ctx, v, w, h, dpr, i.x, i.y);
    ctx.strokeStyle = color;
    ctx.lineWidth = width / v.scale;
    ctx.shadowColor = color;
    ctx.shadowBlur = 10 * dpr;
    ctx.stroke(i.paths.cells[n - i.first]);
    ctx.shadowBlur = 0;
  };
  for (const n of p.agent) ring(n, AGENT, 2.6);
  if (p.focus >= 0) ring(p.focus, HOT, 3);
  if (p.hover >= 0) ring(p.hover, '#ffffff', 2.2);
  if (p.pulse !== null && p.pulse >= 0) ring(p.pulse, '#ffffff', 3);

  // Daqui em diante, px de tela.
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const px = (x: number) => (x - v.cx) * v.scale + w / 2;
  const py = (y: number) => (y - v.cy) * v.scale + h / 2;
  if (lit && lit.edges.length) {
    ctx.save();
    ctx.strokeStyle = LINK;
    ctx.shadowColor = LINK;
    ctx.shadowBlur = 8;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    for (const [a, b] of lit.edges) {
      ctx.moveTo(px(scene.xs[a]), py(scene.ys[a]));
      ctx.lineTo(px(scene.xs[b]), py(scene.ys[b]));
    }
    ctx.stroke();
    ctx.restore();
  }

  ctx.textAlign = 'center';
  // Começo do título dentro da cidade, quando cabe.
  const fs = 15 * k;
  ctx.font = `${fs}px ${p.font}`;
  const cw = ctx.measureText('0').width || fs * 0.4;
  const named = new Set<number>();
  for (const i of shown) {
    i.view.cities.forEach((_, c) => {
      const n = i.first + c;
      const r = scene.rs[n] * v.scale;
      const chars = Math.floor((r * 1.75) / cw);
      if (r < 24 * k || chars < 6) return;
      const x = px(scene.xs[n]);
      const y = py(scene.ys[n]);
      if (x < -r || y < -r || x > w + r || y > h + r) return;
      if (lit && !lit.nodes.has(n)) return;
      named.add(n);
      ctx.fillStyle = states[n] === MASTERED ? '#04060b' : '#cfe9ee';
      wrap(p.titleOf(n), chars).forEach((line, l) => ctx.fillText(line, x, y + r * 0.12 + fs * (0.9 + l * 0.85)));
    });
  }
  /** Nome fora da cidade, legível sobre qualquer fundo. */
  const outside = (n: number, color: string) => {
    const size = 18 * k;
    ctx.font = `${size}px ${p.font}`;
    const line = clip(p.titleOf(n), 26);
    const x = px(scene.xs[n]);
    const y = py(scene.ys[n]) + Math.max(6, scene.rs[n] * v.scale * 0.35) + size * 0.7;
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#04060b';
    ctx.strokeText(line, x, y);
    ctx.fillStyle = color;
    ctx.fillText(line, x, y);
  };
  if (lit) for (const n of lit.order) if (!named.has(n)) outside(n, '#ffffff');
  if (p.focus >= 0 && !named.has(p.focus) && !lit) outside(p.focus, '#ff7be9');

  // Nomes das ilhas.
  const boxes: LabelBox[] = [];
  const size = Math.max(14, Math.min(28, 25 * v.scale)) * k;
  scene.islands.forEach((i, idx) => {
    const x = px(i.label.x);
    const y = py(i.label.y);
    if (x < -300 || x > w + 300 || y < -20 || y > h + 60) return;
    const line = `// ${i.view.title.toUpperCase()}`;
    ctx.font = `${size}px ${p.font}`;
    const tw = ctx.measureText(line).width;
    ctx.save();
    ctx.globalAlpha = lit ? 0.35 : 1;
    ctx.shadowColor = i.view.color;
    ctx.shadowBlur = p.pulse === ~idx ? 26 : 8;
    ctx.fillStyle = p.pulse === ~idx ? '#ffffff' : i.view.color;
    ctx.fillText(line, x, y - size * 0.35);
    ctx.shadowBlur = 0;
    ctx.font = `${size * 0.7}px ${p.font}`;
    ctx.fillStyle = '#7fb0c0';
    const n = i.view.cities.length;
    ctx.fillText(`${n} ${n === 1 ? 'cidade' : 'cidades'}`, x, y + size * 0.4);
    ctx.restore();
    if (i.view.root) boxes.push({ root: i.view.root, x: x - tw / 2 - 6, y: y - size * 1.2, w: tw + 12, h: size * 1.8 });
  });
  ctx.textAlign = 'start';
  return boxes;
}

const CAR_SPEED = 26;
const SHIP_SPEED = 42;

/** Janelas acesas, carros e naves. Só enfeite: nada aqui é dado. */
export function drawLife(
  ctx: CanvasRenderingContext2D,
  v: View,
  w: number,
  h: number,
  dpr: number,
  p: { scene: Scene; states: Uint8Array; traffic: Traffic | null; dimmed: boolean },
  t: number,
): void {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  if (p.dimmed) return;
  const { scene, states, traffic } = p;
  toWorld(ctx, v, w, h, dpr);
  ctx.fillStyle = WINDOW;
  for (const i of scene.islands) {
    if (!inView(i, v, w, h)) continue;
    i.view.cities.forEach((_, c) => {
      const n = i.first + c;
      if (scene.rs[n] * v.scale < 18) return;
      towers(scene, n, TOWERS[states[n]]).forEach(([x, y, tw, th], b) => {
        const s = tw * 0.24;
        for (let r = 0; r * s * 2.4 + s * 2.4 < th; r++) {
          for (let q = 0; q < 2; q++) {
            // Cada janela acende e apaga no próprio ritmo.
            const seed = n * 13 + b * 5 + q;
            const beat = traffic ? Math.floor(t / (1.6 + hash2(seed, r, 3) * 3)) : 0;
            if (hash2(seed, r, beat) < 0.42) continue;
            ctx.fillRect(x + tw * (0.18 + q * 0.42), y + s * 1.2 + r * s * 2.4, s, s);
          }
        }
      });
    });
  }
  if (!traffic) return;

  if (v.scale > 0.25) {
    for (const run of traffic.runs) {
      const cars = Math.min(5, Math.ceil(run.pts.length / 3));
      for (let c = 0; c < cars; c++) {
        // Vai e volta pelo mesmo trecho.
        let d = (t * CAR_SPEED + (c * run.len * 2) / cars) % (run.len * 2);
        const back = d > run.len;
        if (back) d = run.len * 2 - d;
        for (let i = 1; i < run.pts.length; i++) {
          const [ax, ay] = run.pts[i - 1];
          const [bx, by] = run.pts[i];
          const leg = Math.hypot(bx - ax, by - ay);
          if (d > leg && i < run.pts.length - 1) {
            d -= leg;
            continue;
          }
          const f = Math.min(1, d / leg);
          ctx.save();
          ctx.translate(ax + (bx - ax) * f, ay + (by - ay) * f);
          ctx.rotate(Math.atan2(by - ay, bx - ax));
          ctx.fillStyle = back ? '#ff9a6b' : WINDOW;
          ctx.fillRect(-4.5, back ? -5 : 1, 9, 4);
          ctx.restore();
          break;
        }
      }
    }
  }
  traffic.ships.forEach((s, k) => {
    const a = (t * SHIP_SPEED) / Math.max(120, (s.rx + s.ry) / 2) + k * 2.1;
    ctx.save();
    ctx.translate(s.x, s.y);
    ctx.rotate(s.a);
    ctx.translate(Math.cos(a) * s.rx, Math.sin(a) * s.ry);
    ctx.rotate(Math.atan2(Math.cos(a) * s.ry, -Math.sin(a) * s.rx));
    ctx.fillStyle = 'rgba(125,249,255,0.14)';
    ctx.fillRect(-44, -1.5, 36, 3);
    ctx.fillStyle = '#04060b';
    ctx.strokeStyle = AGENT;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(12, 0);
    ctx.lineTo(-8, 6);
    ctx.lineTo(-4, 0);
    ctx.lineTo(-8, -6);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  });
}
