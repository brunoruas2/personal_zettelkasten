export interface DescendantChain {
  /** Índices dos nós da cadeia, incluindo o inicial (ordem de visita). */
  nodes: number[];
  /** Arestas pai → filho percorridas, cada uma uma única vez. */
  edges: [number, number][];
}

/** Profundidade padrão do hover: o nó, os filhos e os netos. */
export const DEFAULT_CHAIN_DEPTH = 2;

/**
 * Cadeia descendente de `start`: segue `children` (lista direcionada, índice
 * do zettel que cita → índices dos citados por link comum) por até `maxDepth`
 * níveis (1 = filhos, 2 = filhos e netos). Iterativa (cadeias longas não
 * estouram a pilha) e com `visited`, então ciclos entre links comuns não
 * travam. Nós no último nível entram na cadeia, mas não são expandidos: as
 * arestas que saem deles não são registradas.
 */
export function descendantChain(
  children: readonly (readonly number[])[],
  start: number,
  maxDepth: number = DEFAULT_CHAIN_DEPTH,
): DescendantChain {
  const nodes: number[] = [];
  const edges: [number, number][] = [];
  if (start < 0 || start >= children.length) return { nodes, edges };
  const visited = new Set<number>([start]);
  const queue = [start];
  const depth = [0];
  for (let head = 0; head < queue.length; head++) {
    const a = queue[head];
    nodes.push(a);
    if (depth[head] >= maxDepth) continue;
    for (const b of children[a]) {
      edges.push([a, b]);
      if (!visited.has(b)) {
        visited.add(b);
        queue.push(b);
        depth.push(depth[head] + 1);
      }
    }
  }
  return { nodes, edges };
}
