export interface DescendantChain {
  /** Índices dos nós da cadeia, incluindo o inicial (ordem de visita). */
  nodes: number[];
  /** Arestas pai → filho percorridas, cada uma uma única vez. */
  edges: [number, number][];
}

/**
 * Cadeia descendente de `start`: segue `children` (lista direcionada, índice
 * do zettel que cita → índices dos citados por link comum) até os nós sem
 * filhos. Iterativa (cadeias longas não estouram a pilha) e com `visited`,
 * então ciclos entre links comuns não travam.
 */
export function descendantChain(children: readonly (readonly number[])[], start: number): DescendantChain {
  const nodes: number[] = [];
  const edges: [number, number][] = [];
  if (start < 0 || start >= children.length) return { nodes, edges };
  const visited = new Set<number>([start]);
  const queue = [start];
  for (let head = 0; head < queue.length; head++) {
    const a = queue[head];
    nodes.push(a);
    for (const b of children[a]) {
      edges.push([a, b]);
      if (!visited.has(b)) {
        visited.add(b);
        queue.push(b);
      }
    }
  }
  return { nodes, edges };
}
