import type { Link, LinkType } from '../models/Link';
import { formatLink, parseLinks } from './LinkParser';

/** Título do zettel que lista o que está em estudo (o mesmo que a skill `azm-sessao` lê). */
export const STUDY_TITLE = 'Estudando no momento';

const STOP_LINE = /^[ \t]*(?:>[ \t]*)?\*\*Parei em:?\*\*:?[ \t]*(.*)$/im;
/** Texto próprio a partir do qual a referência conta como anotada (e não só planejada). */
const WRITTEN_MIN = 80;

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const byTitle = new Intl.Collator('pt-BR', { numeric: true, sensitivity: 'base' });

export interface ReferenceInfo {
  /** Links do corpo, na ordem. */
  links: { title: string; alias?: string; type?: LinkType }[];
  /** Ponto de parada como escrito (com links), ou `''`. */
  stop: string;
  /** Primeiro endereço web do corpo. */
  url: string | null;
  /** Tem texto além de links, endereços e títulos. */
  written: boolean;
}

/** O que a estante precisa saber do corpo de uma referência. */
export function readReference(title: string, body: string): ReferenceInfo {
  const own = body
    .replace(STOP_LINE, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, 'x'.repeat(WRITTEN_MIN))
    .replace(/\[\[[^\]]*\]\]/g, '')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/^#.*$/gm, '')
    .replace(/[^\p{L}\p{N}]+/gu, '');
  const name = title.replace(/[^\p{L}\p{N}]+/gu, '');
  return {
    links: parseLinks(body).map((l) => ({ title: l.target, ...(l.alias && { alias: l.alias }), ...(l.type && { type: l.type }) })),
    stop: STOP_LINE.exec(body)?.[1].trim() ?? '',
    url: /https?:\/\/[^\s<>)\]|"']+/.exec(body)?.[0].replace(/[.,;:]+$/, '') ?? null,
    written: own.length - (own.startsWith(name) ? name.length : 0) >= WRITTEN_MIN,
  };
}

/** Ponto de parada para exibir: cada link vira o rótulo ou o título. */
export function plainStop(stop: string): string {
  return stop.replace(/\[\[[\^@]?([^\]|]+?)(?:\|([^\]]+?))?\]\]/g, (_, target: string, alias?: string) => alias ?? target);
}

/** Troca a linha `> **Parei em:**`; cria se faltar (depois dos links do topo), remove se `text` for vazio. */
export function setStopPoint(body: string, text: string): string {
  const value = text.replace(/\s+/g, ' ').trim();
  const line = `> **Parei em:** ${value}`;
  const hit = STOP_LINE.exec(body);
  if (hit) {
    if (value) return body.slice(0, hit.index) + line + body.slice(hit.index + hit[0].length);
    const before = body.slice(0, hit.index);
    const after = body.slice(hit.index + hit[0].length).replace(/^\n/, '');
    return before + (before === '' || before.endsWith('\n\n') ? after.replace(/^\n+/, '') : after);
  }
  if (!value) return body;
  const top = /^(?:[ \t]*\[\[[\^@][^\]]+\]\][ \t]*(?:\n+|$))*/.exec(body)![0];
  const head = top.trimEnd();
  const rest = body.slice(top.length).replace(/^\n+/, '');
  return [head, line, rest].filter((x) => x !== '').join('\n\n');
}

/** Referências em estudo (`[[@…]]`), na ordem do corpo, sem repetir. */
export function studyList(body: string): { title: string; alias?: string }[] {
  const out: { title: string; alias?: string }[] = [];
  for (const l of parseLinks(body)) {
    if (l.type !== 'source-ref' || out.some((x) => same(x.title, l.target))) continue;
    out.push({ title: l.target, ...(l.alias && { alias: l.alias }) });
  }
  return out;
}

/**
 * Põe ou tira uma referência da lista em estudo. `null` = não dá para fazer sem
 * perder texto (linha com algo além do link) ou o título não cabe num link.
 */
export function setStudying(body: string, title: string, on: boolean): string | null {
  const cites = (line: string) => parseLinks(line).filter((l) => l.type === 'source-ref' && same(l.target, title));
  const lines = body.split('\n');
  if (!on) {
    const kept: string[] = [];
    for (const line of lines) {
      const hits = cites(line);
      if (hits.length === 0) {
        kept.push(line);
        continue;
      }
      const rest = hits.reduce((s, h) => s.replace(h.raw, ''), line);
      if (!/^[\s>*+\-.\d]*(?:\[[ xX]\])?\s*$/.test(rest)) return null;
    }
    return kept.join('\n');
  }
  if (lines.some((l) => cites(l).length > 0)) return body;
  const link = formatLink(title, 'source-ref');
  if (!link) return null;
  for (let i = lines.length - 1; i >= 0; i--) {
    const bullet = /^(\s*[-*+] ).*\[\[@/.exec(lines[i]);
    if (!bullet) continue;
    lines.splice(i + 1, 0, bullet[1] + link);
    return lines.join('\n');
  }
  const head = body.trimEnd();
  return `${head}${head ? '\n\n' : ''}- ${link}`;
}

export interface Shelf {
  parent: Map<string, string>;
  /** Partes de cada referência, na ordem em que ela as lista. */
  children: Map<string, string[]>;
  /** Referências sem pai, por título. */
  roots: string[];
}

/**
 * Aninhamento das referências. Pai = a referência que a de dentro declara
 * (`[[@Pai]]` ou `[[^Pai]]`); sem declaração, a que a lista com link comum.
 * `order`: ids citados em cada corpo, na ordem.
 */
export function buildShelf(refs: { id: string; title: string }[], links: Link[], order: Map<string, string[]>): Shelf {
  const title = new Map(refs.map((r) => [r.id, r.title]));
  const compare = (a: string, b: string) => byTitle.compare(title.get(a)!, title.get(b)!) || (a < b ? -1 : 1);
  const declared = new Map<string, string[]>();
  const listedBy = new Map<string, string[]>();
  for (const l of links) {
    if (l.sourceId === l.targetId || !title.has(l.sourceId) || !title.has(l.targetId)) continue;
    const [map, key, value] = l.type ? [declared, l.sourceId, l.targetId] : [listedBy, l.targetId, l.sourceId];
    const list = map.get(key);
    if (list) list.push(value);
    else map.set(key, [value]);
  }
  const at = (id: string, x: string) => {
    const i = order.get(id)?.indexOf(x) ?? -1;
    return i < 0 ? Infinity : i;
  };
  const rank = (a: number, b: number) => (a === b ? 0 : a - b);

  const ids = refs.map((r) => r.id).sort(compare);
  const parent = new Map<string, string>();
  for (const id of ids) {
    const back = listedBy.get(id) ?? [];
    const up = declared.get(id);
    const pick = up
      ? [...up].sort((a, b) => Number(back.includes(b)) - Number(back.includes(a)) || rank(at(id, a), at(id, b)) || compare(a, b))[0]
      : [...back].sort(compare)[0];
    if (pick !== undefined) parent.set(id, pick);
  }
  // Ciclo: corta uma ligação de cada.
  const safe = new Set<string>();
  for (const id of ids) {
    const path = new Set<string>();
    let x: string | undefined = id;
    while (x !== undefined && !safe.has(x) && !path.has(x)) {
      path.add(x);
      x = parent.get(x);
    }
    if (x !== undefined && path.has(x)) parent.delete(x);
    for (const p of path) safe.add(p);
  }

  const children = new Map<string, string[]>();
  for (const id of ids) {
    const p = parent.get(id);
    if (p === undefined) continue;
    const list = children.get(p);
    if (list) list.push(id);
    else children.set(p, [id]);
  }
  for (const [p, list] of children) list.sort((a, b) => rank(at(p, a), at(p, b)) || compare(a, b));
  return { parent, children, roots: ids.filter((id) => !parent.has(id)) };
}

export interface ShelfRow {
  id: string;
  depth: number;
  /** Níveis cuja trilha vertical atravessa esta linha. */
  rails: number[];
  /** Último irmão visível (canto arredondado). */
  last: boolean;
  /** Tem linhas abaixo dela: desenha a haste. */
  open: boolean;
}

/** Linhas da estante: quem tem partes ou está em `keep`. Sem pai e sem partes vai para `loose`. */
export function shelfRows(shelf: Shelf, keep: Set<string>): { rows: ShelfRow[]; loose: string[] } {
  const rows: ShelfRow[] = [];
  const shows = (id: string) => shelf.children.has(id) || keep.has(id);
  const walk = (id: string, depth: number, rails: number[], last: boolean) => {
    const kids = (shelf.children.get(id) ?? []).filter(shows);
    rows.push({ id, depth, rails, last, open: kids.length > 0 });
    const next = depth > 0 && !last ? [...rails, depth] : rails;
    kids.forEach((k, i) => walk(k, depth + 1, next, i === kids.length - 1));
  };
  for (const r of shelf.roots) if (shelf.children.has(r)) walk(r, 0, [], true);
  return { rows, loose: shelf.roots.filter((r) => !shelf.children.has(r)) };
}

/** A referência e tudo que está dentro dela. */
export function withParts(shelf: Shelf, id: string): string[] {
  const out = [id];
  for (let i = 0; i < out.length; i++) out.push(...(shelf.children.get(out[i]) ?? []));
  return out;
}

/**
 * Índice da parte citada no ponto de parada: o título inteiro ou o trecho antes
 * de " - " ("SICP 1.1"). A citação mais longa vence; -1 se nenhuma.
 */
export function partAtStop(stop: string, titles: string[]): number {
  const text = plainStop(stop).toLowerCase();
  let best = -1;
  let size = 0;
  titles.forEach((t, i) => {
    const full = t.trim().toLowerCase();
    for (const key of [full, full.split(' - ')[0]]) {
      if (key.length < 3 || key.length <= size) continue;
      for (let at = text.indexOf(key); at >= 0; at = text.indexOf(key, at + 1)) {
        const before = text.slice(0, at);
        const after = text.slice(at + key.length);
        if (/[\p{L}\p{N}]$|\d\.$/u.test(before) || /^(?:[\p{L}\p{N}]|\.\d)/u.test(after)) continue;
        best = i;
        size = key.length;
        break;
      }
    }
  });
  return best;
}
