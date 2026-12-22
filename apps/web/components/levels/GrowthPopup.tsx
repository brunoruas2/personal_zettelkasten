'use client';

import { useEffect, useMemo, useState } from 'react';
import { cityRadius, islandGeometry, islandRoads, type City } from '@zettelkasten/core';
import { useAtlasStore, type Growth } from '../../store/useAtlasStore';
import { useLevelsStore } from '../../store/useLevelsStore';
import { useZettelStore } from '../../store/useZettelStore';
import { NeonButton, TitleBar, Win } from '../zkos';
import { useLevelsEnv } from './LevelsContext';
import { useLevelActions } from './actions';
import { tint } from './mapDraw';

/** Espera as mudanças seguidas (autosave, agente em lote) antes de aparecer. */
const SETTLE_MS = 1_500;
const SHOW_MS = 12_000;
/** Filhos a partir dos quais o aviso sugere uma trilha própria. */
const SUGGEST_AT = 30;
const CLOSE_UP = 1.3;

const TEXT = 'text-[length:calc(18px*var(--zk-read-scale,1))]';
const short = (s: string) => (s.length > 34 ? `${s.slice(0, 33)}…` : s);
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Aviso de crescimento no canto inferior direito, com o antes e o depois. */
export function GrowthPopup() {
  const growth = useAtlasStore((s) => s.growth);
  const dismiss = useAtlasStore((s) => s.dismissGrowth);
  const editing = useLevelsStore((s) => s.editing);
  const { isMobile } = useLevelsEnv();
  const [shown, setShown] = useState<string | null>(null);
  const [held, setHeld] = useState(false);
  const hidden = isMobile && editing !== null;

  const current = growth.find((g) => g.island.key === shown);
  const next = current ?? growth[0];

  useEffect(() => {
    if (current || !next || hidden) return;
    const t = setTimeout(() => setShown(next.island.key), SETTLE_MS);
    return () => clearTimeout(t);
  }, [current, next, hidden]);

  useEffect(() => {
    if (!current || held || hidden) return;
    const t = setTimeout(() => dismiss(current.island.key), SHOW_MS);
    return () => clearTimeout(t);
  }, [current, held, hidden, dismiss]);

  useEffect(() => {
    if (!current) setHeld(false);
  }, [current]);

  if (!current || hidden) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed right-3 z-40 w-[min(430px,calc(100vw-24px))]"
      style={{ bottom: isMobile ? 'calc(84px + env(safe-area-inset-bottom))' : 16 }}
      onPointerEnter={() => setHeld(true)}
      onPointerLeave={() => setHeld(false)}
    >
      <Card growth={current} onClose={() => dismiss(current.island.key)} />
    </div>
  );
}

function Card({ growth: g, onClose }: { growth: Growth; onClose: () => void }) {
  const actions = useLevelActions();
  const zettels = useZettelStore((s) => s.zettels);
  const titleOf = (id: string) => short(zettels.find((z) => z.id === id)?.title.trim() || 'Sem título');

  const r = useMemo(() => report(g), [g]);
  const name = g.island.root ? titleOf(g.island.root) : 'Sem trilha';

  const lines: string[] = [];
  if (g.before.length === 0) lines.push(`Nova ilha «${name}» com ${plural(g.after.length, 'cidade', 'cidades')}.`);
  else {
    if (g.born.length === 1) lines.push(`«${titleOf(g.born[0])}» nasceu em ${name}.`);
    else if (g.born.length > 1) lines.push(`${g.born.length} cidades nasceram em ${name}.`);
    if (r.main) {
      const area = r.mainPct > 0 ? ` e +${r.mainPct}% de área` : '';
      lines.push(`«${titleOf(r.main)}» tem agora ${plural(r.mainDeg, 'conexão', 'conexões')}${area}.`);
    }
    if (r.islandPct > 0) lines.push(`A ilha cresceu ${r.islandPct}%.`);
    if (r.pushed > 0) {
      lines.push(`${plural(r.pushed, 'cidade empurrada', 'cidades empurradas')}, no máximo ${r.far.toLocaleString('pt-BR')} cidade de distância.`);
    }
  }
  if (r.main && r.kids >= SUGGEST_AT) lines.push(`Com ${r.kids} filhos, ela já pode virar uma trilha. A decisão é sua.`);

  const look = () => {
    const id = g.born[0] ?? r.main ?? g.after[0]?.id;
    const atlas = useAtlasStore.getState();
    atlas.setTab(g.cluster);
    if (id) atlas.aim(id, CLOSE_UP);
    onClose();
    void actions.go('map');
  };

  return (
    <Win accent={g.color} label="A ilha cresceu">
      <TitleBar onClose={onClose}>{name.toUpperCase()}</TitleBar>
      <div className="p-3">
        <div className="flex gap-2">
          <Shot label="ANTES" cities={g.before} growth={g} box={r.box} after={false} main={r.main} />
          <Shot label="DEPOIS" cities={g.after} growth={g} box={r.box} after main={r.main} />
        </div>
        <p className={`zk-display mx-0 mb-3 mt-2 leading-tight text-zk-text ${TEXT}`}>{lines.join(' ')}</p>
        <div className="flex gap-2">
          <NeonButton variant="hot" onClick={look}>
            VER DE PERTO
          </NeonButton>
          <NeonButton onClick={onClose}>FECHAR</NeonButton>
        </div>
      </div>
    </Win>
  );
}

function Shot({
  label,
  cities,
  growth: g,
  box,
  after,
  main,
}: {
  label: string;
  cities: City[];
  growth: Growth;
  box: string;
  after: boolean;
  main: string | null;
}) {
  const geo = useMemo(() => (cities.length ? islandGeometry(g.island.key, cities) : null), [cities, g.island.key]);
  const roads = useMemo(() => islandRoads(g.island, cities), [cities, g.island]);
  const born = new Set(g.born);
  return (
    <figure className="m-0 min-w-0 flex-1">
      <svg role="img" aria-label={`Ilha ${after ? 'depois' : 'antes'}`} viewBox={box} className="block h-[130px] w-full border border-zk-line bg-zk-inset" preserveAspectRatio="xMidYMid meet">
        {geo && (
          <>
            <path d={geo.shallow} fill="#06131b" stroke="#16414f" strokeWidth={2} />
            <path d={geo.land} fill="#0a1a22" stroke={g.color} strokeWidth={4} />
            {cities.map((c, i) => {
              const isNew = after && born.has(c.id) && g.before.length > 0;
              return (
                <path
                  key={c.id}
                  d={geo.cells[i]}
                  fill={isNew ? '#ffb000' : c.id === main ? tint(g.color, 0.32) : '#12222c'}
                  stroke={isNew ? '#ffb000' : c.id === main ? g.color : '#3d6d7c'}
                  strokeWidth={2}
                />
              );
            })}
            <path d={roads} fill="none" stroke="#cfe9ee" strokeOpacity={0.5} strokeWidth={2} strokeDasharray="4 4" />
          </>
        )}
      </svg>
      <figcaption className={`zk-display text-zk-dim ${TEXT}`}>{label}</figcaption>
    </figure>
  );
}

/** O que mudou, em números para o texto, e a caixa comum aos dois desenhos. */
function report({ island, before, after, born, grew }: Growth) {
  const all = before.concat(after);
  const pad = 40;
  const minX = Math.min(...all.map((c) => c.x - cityRadius(c.deg))) - pad;
  const minY = Math.min(...all.map((c) => c.y - cityRadius(c.deg))) - pad;
  const maxX = Math.max(...all.map((c) => c.x + cityRadius(c.deg))) + pad;
  const maxY = Math.max(...all.map((c) => c.y + cityRadius(c.deg))) + pad;
  const box = `${minX} ${minY} ${maxX - minX} ${maxY - minY}`;

  const parentOf = new Map(island.children.map((c) => [c.id, c.parent]));
  const old = new Map(before.map((c) => [c.id, c]));
  // Protagonista: o pai de quem nasceu; senão quem ganhou conexão.
  const parent = born.map((id) => parentOf.get(id)).find((p) => p !== undefined && old.has(p));
  const main = parent ?? grew.find((id) => old.has(id)) ?? null;

  const pct = (a: number, b: number) => (a > 0 ? Math.round((b / a - 1) * 100) : 0);
  let mainPct = 0;
  let islandPct = 0;
  if (before.length > 0) {
    const g0 = islandGeometry(island.key, before);
    const g1 = islandGeometry(island.key, after);
    islandPct = pct(g0.total, g1.total);
    if (main) {
      mainPct = pct(g0.areas[before.findIndex((c) => c.id === main)] ?? 0, g1.areas[after.findIndex((c) => c.id === main)] ?? 0);
    }
  }
  const moves = after
    .filter((c) => old.has(c.id))
    .map((c) => Math.hypot(c.x - old.get(c.id)!.x, c.y - old.get(c.id)!.y))
    .filter((d) => d > 2);
  const size = (after.reduce((a, c) => a + cityRadius(c.deg), 0) / after.length) * 2;
  return {
    box,
    main,
    mainPct,
    mainDeg: after.find((c) => c.id === main)?.deg ?? 0,
    islandPct,
    kids: main ? island.children.filter((c) => c.parent === main).length : 0,
    pushed: moves.length,
    far: Math.max(0.1, Math.round((Math.max(0, ...moves) / size) * 10) / 10),
  };
}
