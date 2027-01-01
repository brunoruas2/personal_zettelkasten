'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  REFERENCE_SLUG,
  STUDY_TITLE,
  buildShelf,
  readReference,
  studyList,
  type ReferenceInfo,
  type Shelf,
  type ZettelMeta,
} from '@zettelkasten/core';
import { useZettelStore } from '../../store/useZettelStore';
import { useTypesStore } from '../../store/useTypesStore';
import { useLevelsEnv } from './LevelsContext';

interface Read {
  version: string;
  info: ReferenceInfo;
  study: { title: string; alias?: string }[];
}

const versionOf = (z: ZettelMeta) => `${z.updatedAt}:${z.bodyAt}`;
/** Corpos já lidos, por versão: reabrir a tela não relê o que não mudou. */
let cache = new Map<string, Read>();

export interface ShelfData {
  /** `false` enquanto os corpos das referências são lidos. */
  ready: boolean;
  refs: Map<string, ZettelMeta>;
  shelf: Shelf;
  info: (id: string) => ReferenceInfo | undefined;
  /** Nome curto: o rótulo usado em "Estudando no momento", ou o título. */
  nameOf: (id: string) => string;
  /** Ids em estudo, na ordem da lista. */
  studying: string[];
  /** O zettel "Estudando no momento", se existir. */
  studyId: string | undefined;
}

/** Referências, aninhamento e lista em estudo, tirados do texto dos zettels (spec reference-shelf). */
export function useShelf(): ShelfData {
  const zettels = useZettelStore((s) => s.zettels);
  const links = useZettelStore((s) => s.links);
  const excludedTags = useZettelStore((s) => s.graphExcludedTags);
  const assignments = useTypesStore((s) => s.assignments);
  const typeById = useTypesStore((s) => s.typeById);
  const { resolveTitle } = useLevelsEnv();
  const [reads, setReads] = useState(cache);
  const studyId = resolveTitle(STUDY_TITLE);

  const refs = useMemo(() => {
    const ex = new Set(excludedTags);
    const m = new Map<string, ZettelMeta>();
    for (const z of zettels) {
      const a = assignments.get(z.id);
      if (!a || typeById.get(a.typeId)?.slug !== REFERENCE_SLUG) continue;
      if (ex.size === 0 || !z.tags.some((t) => ex.has(t))) m.set(z.id, z);
    }
    return m;
  }, [zettels, assignments, typeById, excludedTags]);

  const wanted = useMemo(() => {
    const list = [...refs.values()];
    const study = studyId && !refs.has(studyId) ? zettels.find((z) => z.id === studyId) : undefined;
    return study ? [...list, study] : list;
  }, [refs, studyId, zettels]);

  useEffect(() => {
    const want = wanted.filter((z) => reads.get(z.id)?.version !== versionOf(z));
    if (want.length === 0) return;
    let off = false;
    void useZettelStore
      .getState()
      .controller?.getBodies(want.map((z) => z.id))
      .then((bodies) => {
        if (off) return;
        const next = new Map(cache);
        for (const z of want) {
          const body = bodies.get(z.id) ?? '';
          next.set(z.id, { version: versionOf(z), info: readReference(z.title, body), study: z.id === studyId ? studyList(body) : [] });
        }
        cache = next;
        setReads(next);
      })
      .catch((err) => console.error('[referências]', err));
    return () => {
      off = true;
    };
  }, [wanted, reads, studyId]);

  return useMemo(() => {
    const order = new Map<string, string[]>();
    for (const id of refs.keys()) {
      const cited = reads.get(id)?.info.links.map((l) => resolveTitle(l.title)).filter((x): x is string => x !== undefined);
      if (cited?.length) order.set(id, cited);
    }
    const alias = new Map<string, string>();
    const studying: string[] = [];
    for (const s of (studyId && reads.get(studyId)?.study) || []) {
      const id = resolveTitle(s.title);
      if (!id || !refs.has(id) || studying.includes(id)) continue;
      studying.push(id);
      if (s.alias) alias.set(id, s.alias);
    }
    return {
      ready: wanted.every((z) => reads.has(z.id)),
      refs,
      shelf: buildShelf([...refs.values()], links, order),
      info: (id: string) => reads.get(id)?.info,
      nameOf: (id: string) => alias.get(id) ?? (refs.get(id)?.title.trim() || 'Sem título'),
      studying,
      studyId,
    };
  }, [refs, reads, links, resolveTitle, studyId, wanted]);
}
