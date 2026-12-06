import { describe, expect, it } from 'vitest';
import { boundariesFromUnits, clampOffset, cutAt, maxOffset, nextPage, prevPage } from './Conveyor';

/** Linhas de 20 px: fronteiras 20, 40, …, n·20. */
const lines = (n: number) => Array.from({ length: n }, (_, i) => (i + 1) * 20);

describe('cutAt', () => {
  it('corta na última fronteira que cabe', () => {
    // H = 110: cabem 5 linhas inteiras (100), a 6ª (até 120) não.
    expect(cutAt(lines(20), 0, 110)).toBe(100);
    expect(cutAt(lines(20), 30, 110)).toBe(140);
  });

  it('bloco mais alto que a janela corta na altura da janela', () => {
    expect(cutAt([20, 500, 520], 20, 100)).toBe(120);
  });
});

describe('maxOffset / clampOffset', () => {
  it('conteúdo que cabe na esquerda não rola', () => {
    expect(maxOffset(lines(4), 100)).toBe(0);
    expect(clampOffset(lines(4), 50, 100)).toBe(0);
  });

  it('o fim aparece na direita no deslocamento máximo', () => {
    const b = lines(20); // total 400
    const H = 110;
    const max = maxOffset(b, H);
    const c = cutAt(b, max, H);
    expect(c + H).toBeGreaterThanOrEqual(400);
    // Um pouco antes, o fim ainda não aparecia.
    expect(cutAt(b, max - 1, H) + H).toBeLessThan(400);
  });

  it('limita negativos e excessos', () => {
    const b = lines(20);
    expect(clampOffset(b, -10, 110)).toBe(0);
    expect(clampOffset(b, 9999, 110)).toBe(maxOffset(b, 110));
  });
});

describe('nextPage / prevPage', () => {
  const b = lines(50); // total 1000
  const H = 100; // 5 linhas por janela

  it('as 3 últimas linhas da direita viram as primeiras da esquerda', () => {
    // s = 0: esquerda 0–100, direita 100–200; últimas 3 da direita começam em 140.
    expect(nextPage(b, 0, H)).toBe(140);
  });

  it('anterior desfaz a próxima', () => {
    const n = nextPage(b, 0, H);
    expect(prevPage(b, n, H)).toBe(0);
    const n2 = nextPage(b, n, H);
    expect(prevPage(b, n2, H)).toBe(n);
  });

  it('nos limites não sai do lugar', () => {
    expect(prevPage(b, 0, H)).toBe(0);
    const max = maxOffset(b, H);
    expect(nextPage(b, max, H)).toBe(max);
  });

  it('bloco gigante: avança sem sobreposição e sem andar para trás', () => {
    const big = [20, 40, 900, 920];
    const n = nextPage(big, 0, 100);
    expect(n).toBeGreaterThan(0);
  });
});

describe('boundariesFromUnits', () => {
  it('não corta dentro de um bloco que se sobrepõe a linhas', () => {
    // Duas linhas lado a lado (célula de tabela) dentro de uma linha de tabela 0–50.
    const units: [number, number][] = [
      [0, 20],
      [20, 40],
      [0, 50],
      [50, 70],
    ];
    expect(boundariesFromUnits(units, 80)).toEqual([50, 70, 80]);
  });

  it('linhas encostadas viram fronteiras separadas', () => {
    expect(boundariesFromUnits([[0, 20], [20, 40]], 40)).toEqual([20, 40]);
  });
});
