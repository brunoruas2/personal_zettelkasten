/** Linha do tempo da busca: mês digitado e agrupamento por mês, no fuso local. */

export interface Period {
  year: number;
  /** 1 a 12. */
  month: number;
}

export interface MonthGroup<T> extends Period {
  /** `AAAA.MM`. */
  key: string;
  items: T[];
}

const YEAR_FIRST = /^(\d{4})[.-](\d{2})$/;
const MONTH_FIRST = /^(\d{2})\/(\d{4})$/;

function toPeriod(term: string): Period | null {
  const a = YEAR_FIRST.exec(term);
  const b = a ? null : MONTH_FIRST.exec(term);
  if (!a && !b) return null;
  const year = Number(a ? a[1] : b![2]);
  const month = Number(a ? a[2] : b![1]);
  return month >= 1 && month <= 12 ? { year, month } : null;
}

/**
 * Separa o mês digitado (`AAAA.MM`, `AAAA-MM` ou `MM/AAAA`) do resto da
 * consulta. Com mais de um mês, vale o último. Um ano sozinho é texto.
 */
export function parsePeriod(query: string): { period: Period | null; text: string } {
  let period: Period | null = null;
  const words: string[] = [];
  for (const term of query.split(/\s+/)) {
    if (!term) continue;
    const p = toPeriod(term);
    if (p) period = p;
    else words.push(term);
  }
  return { period, text: words.join(' ') };
}

export function inPeriod(ms: number, period: Period): boolean {
  const d = new Date(ms);
  return d.getFullYear() === period.year && d.getMonth() + 1 === period.month;
}

/** Agrupa itens já ordenados por data; a ordem de entrada é mantida. */
export function groupByMonth<T>(items: readonly T[], dateOf: (item: T) => number): MonthGroup<T>[] {
  const out: MonthGroup<T>[] = [];
  for (const item of items) {
    const d = new Date(dateOf(item));
    const year = d.getFullYear();
    const month = d.getMonth() + 1;
    const last = out[out.length - 1];
    if (last && last.year === year && last.month === month) last.items.push(item);
    else out.push({ key: `${year}.${String(month).padStart(2, '0')}`, year, month, items: [item] });
  }
  return out;
}

/** "este mês", "há 3 meses", "há 2 anos". */
export function monthAgo({ year, month }: Period, now: number = Date.now()): string {
  const d = new Date(now);
  const n = (d.getFullYear() - year) * 12 + d.getMonth() + 1 - month;
  if (n <= 0) return 'este mês';
  if (n < 24) return n === 1 ? 'há 1 mês' : `há ${n} meses`;
  return `há ${Math.floor(n / 12)} anos`;
}
