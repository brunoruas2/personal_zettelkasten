import type { LinkType } from '../models/Link';

// Matches [[any text]] or [[text|alias]]
const WIKI_LINK_REGEX = /\[\[([^\]|]+?)(?:\|([^\]]+?))?\]\]/g;

export interface ParsedLink {
  raw: string;         // full match: [[target|alias]]
  target: string;      // the zettel title or id being referenced
  alias?: string;      // optional display text
  isParentRef: boolean; // true when written as [[^target]] — target is the parent
  type?: LinkType;      // ausente = link comum
  index: number;       // position in the string
}

const PREFIX: Record<string, LinkType> = { '^': 'parent-ref', '@': 'source-ref' };

/** Separa o prefixo de tipo (`^` pai, `@` fonte) do título escrito num link. */
export function splitLinkTarget(raw: string): { target: string; prefix: string; type?: LinkType } {
  const type = PREFIX[raw.charAt(0)];
  return type ? { target: raw.slice(1), prefix: raw.charAt(0), type } : { target: raw, prefix: '' };
}

/**
 * Texto de um link a partir das partes; o inverso de `parseLinks`. Prefixo
 * digitado no alvo é descartado (quem manda é `type`), e rótulo vazio ou igual
 * ao alvo é omitido. `null` se alvo ou rótulo quebrariam a sintaxe.
 */
export function formatLink(rawTarget: string, type?: LinkType, rawLabel = ''): string | null {
  const target = splitLinkTarget(rawTarget.trim()).target.trim();
  const text = rawLabel.trim();
  if (!target || /[[\]|\n]/.test(target) || /[\]\n]/.test(text)) return null;
  const prefix = type === 'parent-ref' ? '^' : type === 'source-ref' ? '@' : '';
  return `[[${prefix}${target}${text && text !== target ? `|${text}` : ''}]]`;
}

export function parseLinks(body: string): ParsedLink[] {
  const links: ParsedLink[] = [];
  let match: RegExpExecArray | null;

  WIKI_LINK_REGEX.lastIndex = 0;
  while ((match = WIKI_LINK_REGEX.exec(body)) !== null) {
    const rawTarget = match[1].trim();
    const { target, type } = splitLinkTarget(rawTarget);
    links.push({
      raw: match[0],
      target: target.trim(),
      alias: match[2]?.trim(),
      isParentRef: type === 'parent-ref',
      ...(type && { type }),
      index: match.index,
    });
  }

  return links;
}

/**
 * `after` = texto do bloco depois do cursor, que está dentro de um `[[`. O link já
 * tem o `]]` dele adiante? Um `[` antes do `]]` é o começo de outro link.
 */
export function isLinkClosedAhead(after: string): boolean {
  return /^[^[\]\n]*\]\]/.test(after);
}

/**
 * Detects if the cursor is inside an opening [[...
 * Returns the partial text typed so far, or null if not inside a link.
 */
export function detectLinkTrigger(text: string, cursorPos: number): string | null {
  const before = text.slice(0, cursorPos);
  const openIdx = before.lastIndexOf('[[');
  if (openIdx === -1) return null;

  const afterOpen = before.slice(openIdx + 2);
  // If there's a closing ]] before cursor, we're not inside a link
  if (afterOpen.includes(']]')) return null;

  return afterOpen;
}

/**
 * Replaces the current [[partial with [[title]] in the text.
 */
export function completeLinkInText(
  text: string,
  cursorPos: number,
  title: string,
): { newText: string; newCursorPos: number } {
  const before = text.slice(0, cursorPos);
  const openIdx = before.lastIndexOf('[[');
  const replacement = `[[${title}]]`;
  const newText = text.slice(0, openIdx) + replacement + text.slice(cursorPos);
  const newCursorPos = openIdx + replacement.length;
  return { newText, newCursorPos };
}

/**
 * Reescreve `[[antigo]]`, `[[^antigo]]`, `[[@antigo]]` e `[[antigo|rótulo]]` para o título novo
 * num corpo, sem diferenciar caixa. Preserva o prefixo e o rótulo.
 */
export function rewriteLinkTitle(body: string, oldTitle: string, newTitle: string): string {
  const escaped = oldTitle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`\\[\\[([\\^@])?${escaped}(\\|[^\\]]*)?\\]\\]`, 'gi');
  return body.replace(pattern, (_, prefix, label) => `[[${prefix ?? ''}${newTitle}${label ?? ''}]]`);
}
