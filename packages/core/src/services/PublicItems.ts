// Itens de tarefa de um zettel público: leitura e aplicação das ações do visitante.
// Espelhado em apps/api/internal/zettel/items.go; os dois rodam os mesmos casos
// (publicItems.cases.json). Mudou um, mude o outro.

export const PUBLIC_ITEM_MAX_CHARS = 200;
export const PUBLIC_BODY_MAX_BYTES = 64 * 1024;

export type ItemOp =
  | { op: 'set'; text: string; nth: number; checked: boolean }
  | { op: 'add'; text: string };

export interface TaskItem {
  /** índice da linha no corpo */
  line: number;
  indent: string;
  marker: string;
  checked: boolean;
  /** texto cru da linha, usado para identificar o item */
  text: string;
  /** ocorrência entre os itens de mesmo texto */
  nth: number;
}

const ITEM_RE = /^([ \t]*)([-*+]|\d+\.) \[([ xX])\] (.*)$/;
const FENCE_RE = /^[ \t]*(```|~~~)/;
const HEADING_RE = /^#{1,6}[ \t]/;
/** Seção que recebe os itens novos do visitante. */
const INBOX_TITLE = 'Organizar depois';
const INBOX_RE = new RegExp(`^#{1,6}[ \\t]+${INBOX_TITLE}[ \\t]*$`, 'i');

/** Desfaz os escapes de Markdown (`\[` → `[`), para exibir e comparar. */
export function itemLabel(text: string): string {
  return text.replace(/\\([!-/:-@[-`{-~])/g, '$1');
}

/** Para cada linha, se ela está dentro de (ou é) uma cerca de código. */
export function fencedLines(lines: string[]): boolean[] {
  let fence = '';
  return lines.map((line) => {
    const mark = FENCE_RE.exec(line)?.[1] ?? '';
    if (!fence) {
      fence = mark;
      return mark !== '';
    }
    if (mark === fence) fence = '';
    return true;
  });
}

export function parseTaskItems(body: string): TaskItem[] {
  const lines = body.split('\n');
  const fenced = fencedLines(lines);
  const seen = new Map<string, number>();
  const items: TaskItem[] = [];
  lines.forEach((raw, line) => {
    if (fenced[line]) return;
    const m = ITEM_RE.exec(raw.replace(/\r$/, ''));
    if (!m) return;
    const text = m[4].trim();
    if (!text) return;
    const nth = seen.get(text) ?? 0;
    seen.set(text, nth + 1);
    items.push({ line, indent: m[1], marker: m[2], checked: m[3] !== ' ', text, nth });
  });
  return items;
}

function setLine(lines: string[], line: number, checked: boolean) {
  lines[line] = lines[line].replace(/\[[ xX]\]/, checked ? '[x]' : '[ ]');
}

function addItem(body: string, text: string): string {
  const items = parseTaskItems(body);
  const lines = body.split('\n');
  const key = itemLabel(text).toLowerCase();
  const same = items.filter((i) => itemLabel(i.text).toLowerCase() === key);
  if (same.some((i) => !i.checked)) return body;
  if (same.length) {
    setLine(lines, same[0].line, false);
    return lines.join('\n');
  }
  const fenced = fencedLines(lines);
  const head = lines.findIndex((l, i) => !fenced[i] && INBOX_RE.test(l.replace(/\r$/, '')));
  if (head < 0) {
    const base = body.replace(/\s+$/, '');
    const section = `## ${INBOX_TITLE}\n\n- [ ] ${text}`;
    return base ? `${base}\n\n${section}` : section;
  }
  let end = head + 1;
  while (end < lines.length && (fenced[end] || !HEADING_RE.test(lines[end]))) end++;
  const own = items.filter((i) => i.line > head && i.line < end);
  const last = own[own.length - 1];
  if (!last) {
    const blank = head + 1 < lines.length && !lines[head + 1].trim();
    lines.splice(head + (blank ? 2 : 1), 0, ...(blank ? [] : ['']), `- [ ] ${text}`);
    return lines.join('\n');
  }
  // Recuo do item menos aninhado: o novo não vira filho do último.
  const top = own.reduce((a, b) => (b.indent.length < a.indent.length ? b : a));
  const marker = /^[-*+]$/.test(top.marker) ? top.marker : '-';
  let at = last.line + 1;
  while (at < lines.length && lines[at].trim() && /^[ \t]/.test(lines[at]) && lines[at].search(/\S/) > last.indent.length) at++;
  lines.splice(at, 0, `${top.indent}${marker} [ ] ${text}`);
  return lines.join('\n');
}

export function applyItemOps(body: string, ops: ItemOp[]): { body: string; rejected: number } {
  let out = body;
  let rejected = 0;
  for (const op of ops) {
    if (op.op === 'set') {
      const item = parseTaskItems(out).find((i) => i.text === op.text && i.nth === op.nth);
      if (!item || item.checked === op.checked) continue;
      const lines = out.split('\n');
      setLine(lines, item.line, op.checked);
      out = lines.join('\n');
      continue;
    }
    const text = op.text.replace(/[\r\n]+/g, ' ').trim();
    if (!text || [...text].length > PUBLIC_ITEM_MAX_CHARS) {
      rejected++;
      continue;
    }
    const next = addItem(out, text);
    if (next !== out && new TextEncoder().encode(next).length > PUBLIC_BODY_MAX_BYTES) {
      rejected++;
      continue;
    }
    out = next;
  }
  return { body: out, rejected };
}
