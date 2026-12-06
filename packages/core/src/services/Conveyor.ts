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

/** Faixa repetida depois de uma virada de página, em px da janela onde aparece. */
export interface TurnOverlap {
  side: 'left' | 'right';
  top: number;
  bottom: number;
}

/**
 * Linhas que estavam visíveis antes da virada e continuam visíveis depois
 * (change zkos-esteira-destaque-virada). Próxima página: o que era o pé da
 * direita e agora é o topo da esquerda. Anterior: o que era o topo da
 * esquerda e agora é o pé da direita. Sem interseção → `null`.
 */
export function turnOverlap(
  boundaries: readonly number[],
  sOld: number,
  sNew: number,
  H: number,
): TurnOverlap | null {
  if (H <= 0 || Math.abs(sNew - sOld) < 0.5) return null;
  const cOld = cutAt(boundaries, sOld, H);
  const cNew = cutAt(boundaries, sNew, H);
  let top: number;
  let bottom: number;
  let origin: number;
  let side: TurnOverlap['side'];
  if (sNew > sOld) {
    // Esquerda nova [sNew, cNew) ∩ direita antiga [cOld, fimAntigo).
    top = Math.max(sNew, cOld);
    bottom = Math.min(cNew, cutAt(boundaries, cOld, H));
    origin = sNew;
    side = 'left';
  } else {
    // Direita nova [cNew, fimNovo) ∩ esquerda antiga [sOld, cOld).
    top = Math.max(cNew, sOld);
    bottom = Math.min(cutAt(boundaries, cNew, H), cOld);
    origin = cNew;
    side = 'right';
  }
  if (bottom - top < 0.5) return null;
  return { side, top: top - origin, bottom: bottom - origin };
}
