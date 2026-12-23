import { describe, expect, it } from 'vitest';
import { groupByMonth, inPeriod, monthAgo, parsePeriod } from './Timeline';

// Datas montadas no fuso local: os testes valem em qualquer fuso.
const at = (y: number, m: number, d: number, h = 12, min = 0) => new Date(y, m - 1, d, h, min).getTime();

describe('parsePeriod', () => {
  it.each(['2025.10', '2025-10', '10/2025'])('reconhece %s', (q) => {
    expect(parsePeriod(q)).toEqual({ period: { year: 2025, month: 10 }, text: '' });
  });

  it('separa o mês do texto, em qualquer posição', () => {
    expect(parsePeriod('  patterns 10/2025  builder ')).toEqual({ period: { year: 2025, month: 10 }, text: 'patterns builder' });
  });

  it.each(['2025.13', '00/2025', '2025', '2025.1', '2025.10.03', 'v2025.10'])('%s é texto', (q) => {
    expect(parsePeriod(q)).toEqual({ period: null, text: q });
  });

  it('com dois meses vale o último', () => {
    expect(parsePeriod('2025.10 2025.11')).toEqual({ period: { year: 2025, month: 11 }, text: '' });
  });

  it('consulta vazia', () => {
    expect(parsePeriod('   ')).toEqual({ period: null, text: '' });
  });
});

describe('inPeriod', () => {
  it('usa os limites do mês local', () => {
    const oct = { year: 2025, month: 10 };
    expect(inPeriod(at(2025, 10, 1, 0, 0), oct)).toBe(true);
    expect(inPeriod(at(2025, 10, 31, 23, 59), oct)).toBe(true);
    expect(inPeriod(at(2025, 9, 30, 23, 59), oct)).toBe(false);
    expect(inPeriod(at(2025, 11, 1, 0, 0), oct)).toBe(false);
  });
});

describe('groupByMonth', () => {
  it('agrupa mantendo a ordem e separa dezembro de janeiro', () => {
    const dates = [at(2026, 1, 2), at(2025, 12, 31, 23, 59), at(2025, 12, 1), at(2024, 12, 5)];
    const groups = groupByMonth(dates, (d) => d);
    expect(groups.map((g) => [g.key, g.items.length])).toEqual([
      ['2026.01', 1],
      ['2025.12', 2],
      ['2024.12', 1],
    ]);
    expect(groups.flatMap((g) => g.items)).toEqual(dates);
  });

  it('lista vazia', () => {
    expect(groupByMonth([], () => 0)).toEqual([]);
  });
});

describe('monthAgo', () => {
  const now = at(2026, 1, 15);
  it.each([
    [2026, 1, 'este mês'],
    [2026, 2, 'este mês'],
    [2025, 12, 'há 1 mês'],
    [2024, 12, 'há 13 meses'],
    [2024, 1, 'há 2 anos'],
    [2022, 12, 'há 3 anos'],
  ])('%i.%i → %s', (year, month, text) => {
    expect(monthAgo({ year, month }, now)).toBe(text);
  });
});
