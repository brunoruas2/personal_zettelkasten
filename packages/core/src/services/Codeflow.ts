import { normalizeTitle, scanHeadings } from './SectionParser';

/**
 * Fluxo de código: o Markdown que a skill `azm-codeflow` grava, lido como
 * modelo para a visão interativa do Foco. Só leitura — o corpo nunca muda.
 *
 * Contrato (também em `skills/azm-codeflow/SKILL.md`): `## Repositórios`,
 * `## Fluxo` com um `sequenceDiagram` de mensagens numeradas, `## N. …` por
 * passo e `### N.M …` por parte. Fora disso devolve `null` e o app mostra o
 * Markdown. O que não é estrutura fica em blocos `md`: nada some da tela.
 */
export type CodeflowColor = 'azul' | 'verde' | 'laranja' | 'violeta' | 'rosa' | 'amarelo' | 'cinza';

export interface CodeflowApp {
  name: string;
  color: CodeflowColor;
  /** Aplicação cujo código o agente não leu. */
  unread: boolean;
  repo: string | null;
  commit: string | null;
  /** Papel no fluxo e o que mais houver na linha (Markdown). */
  role: string;
}

export interface CodeflowParticipant {
  name: string;
  /** Índice em `apps`. */
  app: number;
}

export interface CodeflowOrigin {
  app: string;
  repo: string;
  file: string;
  symbol: string | null;
}

export type CodeflowBlock =
  | { kind: 'md'; text: string }
  | { kind: 'code'; origin: CodeflowOrigin; lang: string; code: string; notes: string[] };

export interface CodeflowPart {
  /** "4.2"; `null` = conteúdo direto do passo, antes da primeira parte. */
  id: string | null;
  title: string | null;
  blocks: CodeflowBlock[];
}

export interface CodeflowStep {
  n: number;
  /** Texto da mensagem no diagrama. */
  label: string;
  /** Título da seção, quando difere da mensagem. */
  title: string | null;
  /** Índices em `participants`. */
  from: number;
  to: number;
  contract: string | null;
  /** Vazio = passo sem detalhe. */
  parts: CodeflowPart[];
}

export interface Codeflow {
  summary: string;
  apps: CodeflowApp[];
  participants: CodeflowParticipant[];
  steps: CodeflowStep[];
  /** Texto solto de `## Repositórios` e `## Fluxo`. */
  extra: string;
  /** Demais seções ("Deixado de fora", anotações), na ordem do corpo. */
  rest: string;
}

const COLORS: CodeflowColor[] = ['azul', 'verde', 'laranja', 'violeta', 'rosa', 'amarelo'];
/** Tons claros que a skill usa na `box` do Mermaid. */
const BOX_COLORS: Record<string, CodeflowColor> = {
  '191,219,254': 'azul',
  '167,243,208': 'verde',
  '254,215,170': 'laranja',
  '221,214,254': 'violeta',
  '251,207,232': 'rosa',
  '254,240,138': 'amarelo',
  '212,212,216': 'cinza',
};
const UNREAD_RE = /c[óo]digo n[ãa]o lido/i;

const clean = (lines: string[]): string => lines.join('\n').replace(/^(?:[ \t]*\n)+/, '').trimEnd();

/** Nome da aplicação sem a marca "(código não lido)". */
const appName = (raw: string): string => raw.replace(/\s*\([^)]*\)\s*$/, '').trim();

interface Segment {
  title: string | null;
  level: number;
  lines: string[];
}

/** Corta em cabeçalhos de nível até `max`; o primeiro segmento é o que vem antes deles. */
function segments(lines: string[], max: number): Segment[] {
  const heads = scanHeadings(lines).filter((h) => h.level <= max);
  const out: Segment[] = [{ title: null, level: 0, lines: lines.slice(0, heads[0]?.idx ?? lines.length) }];
  heads.forEach((h, k) => {
    out.push({ title: h.title, level: h.level, lines: lines.slice(h.idx, heads[k + 1]?.idx ?? lines.length) });
  });
  return out;
}

interface Fence {
  start: number;
  /** Linha da cerca de fechamento. */
  end: number;
  lang: string;
}

function fenceAt(lines: string[], start: number): Fence | null {
  const open = /^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)/.exec(lines[start] ?? '');
  if (!open) return null;
  const mark = open[1];
  for (let i = start + 1; i < lines.length; i++) {
    const t = lines[i].trim();
    if (t.length >= mark.length && t[0] === mark[0] && [...t].every((c) => c === mark[0])) {
      return { start, end: i, lang: open[2].toLowerCase() };
    }
  }
  return null;
}

function parseRepos(lines: string[]): { apps: CodeflowApp[]; rest: string[] } {
  const apps: CodeflowApp[] = [];
  const rest: string[] = [];
  for (const line of lines) {
    const m = /^[-*]\s+\*\*(.+?)\*\*\s*(?:\(([^)]*)\))?\s*:?\s*(.*)$/.exec(line);
    if (!m) {
      rest.push(line);
      continue;
    }
    const hint = (m[2] ?? '').toLowerCase();
    const at = /`([^`]+)`\s*@\s*`([^`]+)`/.exec(m[3]);
    const unread = UNREAD_RE.test(line);
    const word = COLORS.find((c) => hint.includes(c));
    apps.push({
      name: appName(m[1]),
      color: unread ? 'cinza' : (word ?? COLORS[apps.length % COLORS.length]),
      unread,
      repo: at?.[1] ?? null,
      commit: at?.[2] ?? null,
      role: (at ? m[3].replace(at[0], '') : m[3]).replace(/\s{2,}/g, ' ').trim(),
    });
  }
  return { apps, rest };
}

interface Message {
  n: number;
  label: string;
  from: number;
  to: number;
}

const ID = '[\\p{L}\\p{N}_.]+';
const PARTICIPANT_RE = new RegExp(`^(?:participant|actor)\\s+(${ID})(?:\\s+as\\s+(.+))?$`, 'u');
const MESSAGE_RE = new RegExp(`^(${ID})\\s*(?:<<-->>|<<->>|-->>|->>|-->|->|--\\)|-\\)|--x|-x)\\s*[+-]?\\s*(${ID})\\s*:\\s*(.*)$`, 'u');
const BOX_RE = /^box(?:\s+((?:rgba?|hsla?)\([^)]*\)|transparent))?(?:\s+(.*))?$/;

/** Só o subconjunto que a skill escreve; qualquer outra instrução devolve `null`. */
function parseDiagram(
  lines: string[],
  apps: CodeflowApp[],
): { participants: CodeflowParticipant[]; messages: Message[] } | null {
  const participants: CodeflowParticipant[] = [];
  const messages: Message[] = [];
  const byId = new Map<string, number>();
  let box: number | null = null;
  let started = false;

  const findApp = (name: string) => apps.findIndex((a) => normalizeTitle(a.name) === normalizeTitle(name));
  const addApp = (raw: string): number => {
    const unread = UNREAD_RE.test(raw);
    apps.push({
      name: appName(raw) || raw,
      color: unread ? 'cinza' : COLORS[apps.length % COLORS.length],
      unread,
      repo: null,
      commit: null,
      role: '',
    });
    return apps.length - 1;
  };
  const declared = apps.length;
  const add = (id: string, name: string): number => {
    let app = box;
    if (app === null) {
      const same = findApp(name);
      app = same >= 0 ? same : declared === 1 ? 0 : addApp(name);
    }
    participants.push({ name, app });
    byId.set(id, participants.length - 1);
    return participants.length - 1;
  };

  for (const raw of lines) {
    const line = raw.trim().replace(/;$/, '');
    if (!line || line.startsWith('%%')) continue;
    if (!started) {
      if (line !== 'sequenceDiagram') return null;
      started = true;
      continue;
    }
    if (line === 'autonumber') continue;
    if (line === 'end') {
      if (box === null) return null;
      box = null;
      continue;
    }
    const b = BOX_RE.exec(line);
    if (b) {
      if (box !== null) return null;
      const name = (b[2] ?? '').trim();
      const found = findApp(appName(name) || name);
      box = found >= 0 ? found : addApp(name || 'Aplicação');
      if (UNREAD_RE.test(name)) apps[box].unread = true;
      const rgb = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/.exec(b[1] ?? '');
      const known = rgb && BOX_COLORS[`${rgb[1]},${rgb[2]},${rgb[3]}`];
      if (known) apps[box].color = known;
      if (apps[box].unread) apps[box].color = 'cinza';
      continue;
    }
    const p = PARTICIPANT_RE.exec(line);
    if (p) {
      if (byId.has(p[1])) return null;
      add(p[1], (p[2] ?? p[1]).trim());
      continue;
    }
    const m = MESSAGE_RE.exec(line);
    const text = m && /^(\d+)[.)]\s+(.+)$/.exec(m[3].replace(/<br\s*\/?>/gi, ' ').trim());
    if (!m || !text) return null;
    const n = Number(text[1]);
    if (messages.some((x) => x.n === n)) return null;
    const from = byId.get(m[1]) ?? add(m[1], m[1]);
    const to = byId.get(m[2]) ?? add(m[2], m[2]);
    messages.push({ n, label: text[2], from, to });
  }
  return messages.length > 0 ? { participants, messages } : null;
}

const ORIGIN_RE = /^\*\*(.+?)\*\*\s*·\s*`([^`]+)`\s*›\s*`([^`]+)`(?:\s*›\s*`([^`]+)`)?\s*$/;

/** Separa origem + trecho + notas; o resto vira Markdown na ordem original. */
function parseBlocks(lines: string[]): CodeflowBlock[] {
  const blocks: CodeflowBlock[] = [];
  let md: string[] = [];
  const flush = () => {
    const text = clean(md);
    if (text) blocks.push({ kind: 'md', text });
    md = [];
  };
  const skipBlank = (i: number) => {
    while (i < lines.length && !lines[i].trim()) i++;
    return i;
  };

  let i = 0;
  while (i < lines.length) {
    const o = ORIGIN_RE.exec(lines[i].trim());
    const fence = o && fenceAt(lines, skipBlank(i + 1));
    if (o && fence) {
      flush();
      const notes: string[] = [];
      let next = fence.end + 1;
      let j = skipBlank(next);
      while (j < lines.length && /^[-*]\s+/.test(lines[j])) {
        const item = [lines[j].replace(/^[-*]\s+/, '')];
        j++;
        // Continuação do item: linhas recuadas.
        while (j < lines.length && /^\s+\S/.test(lines[j])) item.push(lines[j++]);
        notes.push(item.join('\n'));
        next = j;
      }
      blocks.push({
        kind: 'code',
        origin: { app: o[1], repo: o[2], file: o[3], symbol: o[4] ?? null },
        lang: fence.lang,
        code: lines.slice(fence.start + 1, fence.end).join('\n'),
        notes,
      });
      i = next;
      continue;
    }
    const plain = fenceAt(lines, i);
    const end = plain ? plain.end : i;
    md.push(...lines.slice(i, end + 1));
    i = end + 1;
  }
  flush();
  return blocks;
}

function parseStep(m: Message, seg: Segment | undefined): CodeflowStep {
  const step: CodeflowStep = { n: m.n, label: m.label, title: null, from: m.from, to: m.to, contract: null, parts: [] };
  if (!seg) return step;
  const title = (seg.title ?? '').replace(/^\d+\\?[.)]\s*/, '');
  if (normalizeTitle(title) !== normalizeTitle(m.label)) step.title = title;

  const drafts: { id: string | null; title: string | null; lines: string[] }[] = [{ id: null, title: null, lines: [] }];
  segments(seg.lines.slice(1), 3).forEach((s) => {
    const p = s.title !== null ? /^(\d+)\.(\d+)\\?[.)]?\s+(.+)$/.exec(s.title) : null;
    if (p && Number(p[1]) === m.n) drafts.push({ id: `${p[1]}.${p[2]}`, title: p[3], lines: s.lines.slice(1) });
    else drafts[drafts.length - 1].lines.push(...s.lines);
  });

  // Contrato: a primeira frase da linha; o que vier depois segue como texto.
  const head = drafts[0].lines;
  let i = 0;
  while (i < head.length) {
    const fence = fenceAt(head, i);
    if (fence) {
      i = fence.end + 1;
      continue;
    }
    const c = /^\s*\**Contrato:\**\s*(.+?)(?:\.\s+(.*)|\.?\s*)$/i.exec(head[i]);
    if (c) {
      step.contract = c[1].replace(/`/g, '');
      head.splice(i, 1, ...(c[2] ? [c[2]] : []));
      break;
    }
    i++;
  }

  step.parts = drafts
    .map((d) => ({ id: d.id, title: d.title, blocks: parseBlocks(d.lines) }))
    .filter((p) => p.id !== null || p.blocks.length > 0);
  return step;
}

export function parseCodeflow(body: string): Codeflow | null {
  // Saída barata: roda a cada gravação de qualquer zettel aberto no Foco.
  if (!body.includes('sequenceDiagram')) return null;
  const [intro, ...sections] = segments(body.split(/\r?\n/), 2);
  const take = (title: string) =>
    sections.find((s) => s.level === 2 && normalizeTitle(s.title ?? '') === title);
  const reposSeg = take('repositórios');
  const flowSeg = take('fluxo');
  if (!reposSeg || !flowSeg) return null;

  const { apps, rest: reposRest } = parseRepos(reposSeg.lines.slice(1));
  if (apps.length === 0) return null;

  const flowLines = flowSeg.lines.slice(1);
  let fence: Fence | null = null;
  for (let i = 0; i < flowLines.length && !fence; i++) {
    const f = fenceAt(flowLines, i);
    if (f?.lang === 'mermaid') fence = f;
    else if (f) i = f.end;
  }
  if (!fence) return null;
  const diagram = parseDiagram(flowLines.slice(fence.start + 1, fence.end), apps);
  if (!diagram) return null;

  const used = new Set<Segment>([reposSeg, flowSeg]);
  const steps = diagram.messages.map((m) => {
    const seg = sections.find((s) => s.level === 2 && !used.has(s) && new RegExp(`^${m.n}\\\\?[.)]\\s`).test(s.title ?? ''));
    if (seg) used.add(seg);
    return parseStep(m, seg);
  });

  const extra = [clean(reposRest), clean([...flowLines.slice(0, fence.start), ...flowLines.slice(fence.end + 1)])];
  return {
    summary: clean(intro.lines),
    apps,
    participants: diagram.participants,
    steps,
    extra: extra.filter(Boolean).join('\n\n'),
    rest: sections
      .filter((s) => !used.has(s))
      .map((s) => clean(s.lines))
      .join('\n\n'),
  };
}

/**
 * Liga cada nota que começa com um trecho em crases à primeira linha do código
 * que o contém: as duas levam a mesma letra. Sem correspondência, sem letra.
 */
export function linkNotes(code: string, notes: string[]): { lines: Map<number, string>; notes: (string | null)[] } {
  const src = code.split('\n');
  const lines = new Map<number, string>();
  const marks = notes.map((note) => {
    const quoted = /^`([^`]+)`/.exec(note.trim())?.[1].trim();
    if (!quoted) return null;
    const free = src.findIndex((l, i) => !lines.has(i) && l.includes(quoted));
    const at = free >= 0 ? free : src.findIndex((l) => l.includes(quoted));
    if (at < 0) return null;
    const letter = lines.get(at) ?? String.fromCharCode(97 + lines.size);
    if (lines.size >= 26 && !lines.has(at)) return null;
    lines.set(at, letter);
    return letter;
  });
  return { lines, notes: marks };
}
