/**
 * Esteira de duas colunas (change zkos-duas-colunas-esteira): o mesmo conteúdo
 * em duas janelas de altura `H`. A esquerda mostra `[s, corte)`, a direita
 * começa no corte. Tudo em px, a partir do topo do conteúdo.
 *
 * `boundaries`: posições onde se pode cortar (fim de uma linha ou bloco
 * inteiro), em ordem crescente, sem repetição; a última é a altura total do
 * conteúdo. O componente as mede no DOM; aqui só a aritmética.
 */

/** Menor índice `i` com `boundaries[i] > x` (busca binária). */
function firstAbove(boundaries: readonly number[], x: number): number {
  let lo = 0;
  let hi = boundaries.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (boundaries[mid] > x) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

/** Altura total = última fronteira (0 sem conteúdo). */
export function conveyorTotal(boundaries: readonly number[]): number {
  return boundaries.length ? boundaries[boundaries.length - 1] : 0;
}

/**
 * Ponto de corte da janela que começa em `s`: a maior fronteira em `(s, s + H]`.
 * Sem nenhuma (bloco mais alto que a janela), corta na altura da janela.
 */
export function cutAt(boundaries: readonly number[], s: number, H: number): number {
  const i = firstAbove(boundaries, s + H) - 1;
  if (i >= 0 && boundaries[i] > s) return boundaries[i];
  return s + H;
}

/**
 * Maior deslocamento útil: o menor `s` em que o fim do conteúdo já aparece na
 * direita. Conteúdo que cabe na esquerda → 0.
 */
export function maxOffset(boundaries: readonly number[], H: number): number {
  const total = conveyorTotal(boundaries);
  if (H <= 0 || total <= H) return 0;
  // Menor fronteira b ≥ total − H: com s = b − H, o corte é b e a direita
  // (de b até b + H) alcança o fim.
  const i = firstAbove(boundaries, total - H - 1e-6);
  const b = boundaries[Math.min(i, boundaries.length - 1)];
  return Math.max(0, b - H);
}

/** Limita `s` a `[0, maxOffset]`. */
export function clampOffset(boundaries: readonly number[], s: number, H: number): number {
  if (!Number.isFinite(s) || s < 0) return 0;
  return Math.min(s, maxOffset(boundaries, H));
}

/**
 * Próxima página: as `overlap` últimas linhas visíveis por inteiro na direita
 * passam a ser as primeiras da esquerda. Sem linhas para recuar (bloco
 * gigante), avança sem sobreposição. Nunca anda para trás.
 */
export function nextPage(boundaries: readonly number[], s: number, H: number, overlap = 3): number {
  const max = maxOffset(boundaries, H);
  if (s >= max) return max;
  const c = cutAt(boundaries, s, H);
  const end = cutAt(boundaries, c, H);
  // Índice da fronteira `end` (ou da última abaixo dela, se o corte foi por altura).
  const iEnd = firstAbove(boundaries, end + 1e-6) - 1;
  let next = iEnd - overlap >= 0 ? boundaries[iEnd - overlap] : 0;
  if (next <= s) next = c > s ? c : s + H;
  return Math.min(next, max);
}

/**
 * Página anterior: o menor ponto de partida (0 ou fronteira) abaixo de `s` cuja
 * próxima página chega a `s`, de modo que as primeiras linhas atuais voltem ao
 * pé da direita. Desfaz `nextPage` quando ela partiu de 0 ou de uma fronteira.
 */
export function prevPage(boundaries: readonly number[], s: number, H: number, overlap = 3): number {
  if (s <= 0) return 0;
  const candidates = [0, ...boundaries.slice(0, firstAbove(boundaries, s - 1e-6))].filter((b) => b < s);
  // nextPage cresce com o ponto de partida: busca binária pelo primeiro que alcança s.
  let lo = 0;
  let hi = candidates.length - 1;
  let found = candidates.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (nextPage(boundaries, candidates[mid], H, overlap) >= s - 1e-6) {
      found = mid;
      hi = mid - 1;
    } else lo = mid + 1;
  }
  return candidates[Math.max(0, found)] ?? 0;
}

/**
 * Junta intervalos verticais `[top, bottom]` (linhas, blocos indivisíveis) que
 * se sobrepõem e devolve as fronteiras válidas de corte: o fundo de cada grupo,
 * em ordem, com `total` no fim. Um corte nunca cai dentro de um intervalo.
 */
export function boundariesFromUnits(units: ReadonlyArray<readonly [number, number]>, total: number): number[] {
  const sorted = units
    .filter(([t, b]) => Number.isFinite(t) && Number.isFinite(b) && b > t)
    .slice()
    .sort((a, b) => a[0] - b[0]);
  const out: number[] = [];
  let curBottom = -Infinity;
  const EPS = 0.5;
  for (const [t, b] of sorted) {
    if (t < curBottom - EPS) {
      curBottom = Math.max(curBottom, b);
    } else {
      if (curBottom > 0) out.push(curBottom);
      curBottom = b;
    }
  }
  if (curBottom > 0) out.push(curBottom);
  const rounded = out.map((b) => Math.ceil(b)).filter((b) => b > 0 && b < total);
  const uniq = Array.from(new Set(rounded)).sort((a, b) => a - b);
  if (total > 0) uniq.push(Math.ceil(total));
  return uniq;
}

/** Marca de continuação depois de uma virada de página, em px da janela onde aparece. */
export interface TurnMark {
  side: 'left' | 'right';
  /** Altura da linha verde. */
  line: number;
  /** Faixa das setas (linhas da página antiga junto da linha), `top ≤ bottom`. */
  top: number;
  bottom: number;
}

/**
 * Onde marcar a continuação depois de uma virada (change
 * zkos-esteira-destaque-virada). Próxima página: o ponto onde terminava a
 * direita antiga; anterior: onde começava a esquerda antiga. O ponto é
 * marcado na coluna em que está agora — numa rolagem pequena (fim do
 * conteúdo) o fim antigo da direita pode continuar na direita. As setas
 * cobrem, na mesma coluna, até `bandLines` linhas da página antiga junto da
 * marca (o fim da página é o que se lê na hora de virar).
 * Ponto fora da tela → `null`.
 */
export function turnMark(
  boundaries: readonly number[],
  sOld: number,
  sNew: number,
  H: number,
  bandLines = 5,
): TurnMark | null {
  if (H <= 0 || Math.abs(sNew - sOld) < 0.5) return null;
  const forward = sNew > sOld;
  const cOld = cutAt(boundaries, sOld, H);
  const endOld = cutAt(boundaries, cOld, H);
  const cNew = cutAt(boundaries, sNew, H);
  const endNew = cutAt(boundaries, cNew, H);
  const y = forward ? endOld : sOld;
  const E = 0.5;
  // No ponto exato do corte: a próxima marca o pé da esquerda; a anterior, o topo da direita.
  const inLeft = forward ? y > sNew + E && y <= cNew + E : y >= sNew - E && y < cNew - E;
  const inRight = !inLeft && y >= cNew - E && y <= endNew + E;
  if (!inLeft && !inRight) return null;
  const origin = inLeft ? sNew : cNew;
  const colStart = origin;
  const colEnd = inLeft ? cNew : endNew;
  // Próxima: as últimas linhas antes da marca (sem passar do começo da antiga
  // direita nem da coluna). Anterior: as primeiras linhas depois dela.
  let top: number;
  let bottom: number;
  if (forward) {
    const i = firstAbove(boundaries, y + E) - 1; // fronteira da marca
    const linesTop = i - bandLines >= 0 ? boundaries[i - bandLines] : 0;
    top = Math.min(y, Math.max(colStart, cOld, linesTop));
    bottom = y;
  } else {
    const j = firstAbove(boundaries, y + E) + bandLines - 1;
    const linesBottom = j < boundaries.length ? boundaries[j] : conveyorTotal(boundaries);
    top = y;
    bottom = Math.max(y, Math.min(colEnd, cOld, linesBottom));
  }
  return { side: inLeft ? 'left' : 'right', line: y - origin, top: top - origin, bottom: bottom - origin };
}
