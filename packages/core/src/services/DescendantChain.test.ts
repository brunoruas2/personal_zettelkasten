import { describe, expect, it } from 'vitest';
import { descendantChain } from './DescendantChain';

describe('descendantChain', () => {
  it('cadeia simples até a folha', () => {
    // 0 → 1 → 2
    const r = descendantChain([[1], [2], []], 0);
    expect(r.nodes).toEqual([0, 1, 2]);
    expect(r.edges).toEqual([[0, 1], [1, 2]]);
  });

  it('cadeia ramificada não inclui o que está fora', () => {
    // 0 → 1,2 ; 1 → 3 ; 4 → 0 (pai, fora)
    const r = descendantChain([[1, 2], [3], [], [], [0]], 0);
    expect([...r.nodes].sort()).toEqual([0, 1, 2, 3]);
    expect(r.nodes).not.toContain(4);
    expect(r.edges).toHaveLength(3);
  });

  it('ciclo A↔B visita cada nó uma vez', () => {
    const r = descendantChain([[1], [0]], 0);
    expect(r.nodes).toEqual([0, 1]);
    expect(r.edges).toEqual([[0, 1], [1, 0]]);
  });

  it('nó sem filhos devolve só ele', () => {
    const r = descendantChain([[1], []], 1);
    expect(r.nodes).toEqual([1]);
    expect(r.edges).toEqual([]);
  });

  it('índice inválido devolve vazio', () => {
    expect(descendantChain([[]], -1)).toEqual({ nodes: [], edges: [] });
    expect(descendantChain([[]], 5)).toEqual({ nodes: [], edges: [] });
  });

  it('diamante não repete nó', () => {
    // 0 → 1,2 ; 1 → 3 ; 2 → 3
    const r = descendantChain([[1, 2], [3], [3], []], 0);
    expect(r.nodes).toHaveLength(4);
    expect(r.edges).toHaveLength(4);
  });

  it('limita a 2 níveis por padrão (sem a aresta C→D)', () => {
    // 0 → 1 → 2 → 3
    const r = descendantChain([[1], [2], [3], []], 0);
    expect(r.nodes).toEqual([0, 1, 2]);
    expect(r.edges).toEqual([[0, 1], [1, 2]]);
  });

  it('maxDepth explícito: 0, 1 e valor grande', () => {
    const chain = [[1], [2], [3], []];
    expect(descendantChain(chain, 0, 0)).toEqual({ nodes: [0], edges: [] });
    expect(descendantChain(chain, 0, 1)).toEqual({ nodes: [0, 1], edges: [[0, 1]] });
    expect(descendantChain(chain, 0, 99).nodes).toEqual([0, 1, 2, 3]);
  });

  it('ciclo longo não alcança nós além de 2 níveis', () => {
    // anel de 10 nós: i → i+1
    const ring = Array.from({ length: 10 }, (_, i) => [(i + 1) % 10]);
    const r = descendantChain(ring, 0);
    expect(r.nodes).toEqual([0, 1, 2]);
  });
});
