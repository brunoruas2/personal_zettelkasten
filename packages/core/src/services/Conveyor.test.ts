import { describe, expect, it } from 'vitest';
import { boundariesFromUnits, clampOffset, cutAt, maxOffset, nextPage, prevPage, turnMark } from './Conveyor';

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

describe('turnMark', () => {
  const b = lines(50); // total 1000
  const H = 100;

  it('próxima página: marca o fim antigo da direita, no pé das repetidas na esquerda', () => {
    // Antes: direita 100–200. Depois: s = 140, esquerda 140–240. Marca em 200.
    expect(turnMark(b, 0, nextPage(b, 0, H), H)).toEqual({ side: 'left', line: 60, top: 0, bottom: 60 });
  });

  it('página anterior: marca o topo antigo da esquerda, agora na direita', () => {
    // Antes: esquerda 140–240. Depois: s = 0, direita 100–200. Marca em 140.
    expect(turnMark(b, 140, prevPage(b, 140, H), H)).toEqual({ side: 'right', line: 40, top: 40, bottom: 100 });
  });

  it('rolagem pequena no fim: o fim antigo da direita continua na direita', () => {
    const short = lines(12); // total 240, máximo 40
    const n = nextPage(short, 0, H);
    expect(n).toBe(40);
    // Antes: direita 100–200. Depois: esquerda 40–140, direita 140–240. Marca em 200.
    expect(turnMark(short, 0, n, H)).toEqual({ side: 'right', line: 60, top: 0, bottom: 60 });
  });

  it('setas só nas 5 últimas linhas antes da marca', () => {
    const b30 = lines(30); // total 600
    const H2 = 200; // 10 linhas por coluna
    const n = nextPage(b30, 0, H2);
    expect(n).toBe(200); // limitado pelo máximo: esquerda 200–400
    // Marca em 400 (fim antigo da direita), pé da esquerda; setas 300–400.
    expect(turnMark(b30, 0, n, H2)).toEqual({ side: 'left', line: 200, top: 100, bottom: 200 });
  });

  it('anterior: setas só nas 5 primeiras linhas depois da marca', () => {
    const b30 = lines(30);
    const H2 = 200;
    // Antes: esquerda 200–400. Depois: s = 0, direita 200–400. Marca em 200; setas 200–300.
    expect(turnMark(b30, 200, 0, H2)).toEqual({ side: 'right', line: 0, top: 0, bottom: 100 });
  });

  it('sem movimento ou ponto fora da tela não marca', () => {
    expect(turnMark(b, 140, 140, H)).toBeNull();
    expect(turnMark(b, 0, 600, H)).toBeNull();
  });
});
