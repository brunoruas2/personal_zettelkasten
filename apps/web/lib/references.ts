import { REFERENCE_SLUG } from '@zettelkasten/core';
import { useTypesStore } from '../store/useTypesStore';
import { saveType } from './typeSync';

/** O zettel é do tipo Referência (livro, capítulo, artigo: alvo de `[[@fonte]]`)? */
export function isReference(zettelId: string): boolean {
  const { assignments, typeById } = useTypesStore.getState();
  const a = assignments.get(zettelId);
  return !!a && typeById.get(a.typeId)?.slug === REFERENCE_SLUG;
}

/** Id do tipo Referência; cria o tipo na primeira vez. */
export async function ensureReferenceType(): Promise<string> {
  const existing = useTypesStore.getState().types.find((t) => t.slug === REFERENCE_SLUG);
  if (existing) return existing.id;
  const res = await saveType({
    name: 'Referência',
    icon: '📚',
    color: '#94a3b8',
    template: '',
    protectedSections: [],
    levels: [],
    countsProgress: false,
  });
  if (!res.ok) throw new Error(res.errors[0]);
  return res.type.id;
}
