export interface NodeColorRule {
  zettelId: string;
  zettelTitle: string;
  color: string;
}

export const CLUSTER_COLORS = [
  { id: 'coral',   hex: '#f87171', label: 'Coral'   },
  { id: 'orange',  hex: '#fb923c', label: 'Laranja' },
  { id: 'amber',   hex: '#fbbf24', label: 'Âmbar'   },
  { id: 'lime',    hex: '#a3e635', label: 'Lima'    },
  { id: 'emerald', hex: '#34d399', label: 'Verde'   },
  { id: 'sky',     hex: '#38bdf8', label: 'Azul'    },
  { id: 'violet',  hex: '#a78bfa', label: 'Violeta' },
  { id: 'pink',    hex: '#f472b6', label: 'Rosa'    },
];

const STORAGE_KEY = 'zettel_node_colors';

export function getNodeColorRules(): NodeColorRule[] {
  try {
    const raw = typeof window !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null;
    if (!raw) return [];
    return JSON.parse(raw) as NodeColorRule[];
  } catch {
    return [];
  }
}

export function saveNodeColorRules(rules: NodeColorRule[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(rules));
  } catch {}
}

export const EXCLUDED_TAGS_KEY = 'zettel_graph_excluded_tags';

/**
 * Tags ocultas do mapa, guardadas neste aparelho; `null` = nunca vieram do
 * servidor. O mapa espera por elas: sem isso, as notas ocultas ganhariam cidade
 * no boot e a perderiam segundos depois.
 */
export function getSavedExcludedTags(): string[] | null {
  try {
    const raw = typeof window !== 'undefined' ? localStorage.getItem(EXCLUDED_TAGS_KEY) : null;
    return raw === null ? null : (JSON.parse(raw) as string[]);
  } catch {
    return null;
  }
}

export function saveExcludedTags(tags: string[]): void {
  try {
    localStorage.setItem(EXCLUDED_TAGS_KEY, JSON.stringify(tags));
  } catch {}
}
