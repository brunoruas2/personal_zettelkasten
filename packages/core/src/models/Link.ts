/** `parent-ref` = `[[^alvo]]` (o alvo é o pai); `source-ref` = `[[@alvo]]` (o alvo é a fonte). */
export type LinkType = 'parent-ref' | 'source-ref';

export interface Link {
  sourceId: string;
  targetId: string;
  /** Ausente = link comum de conhecimento. */
  type?: LinkType;
}

export interface GraphNode {
  id: string;
  title: string;
  connectionCount: number;
}

export interface GraphEdge {
  source: string;
  target: string;
}

export interface Graph {
  nodes: GraphNode[];
  edges: GraphEdge[];
}
