'use client';

import type { ReactNode } from 'react';
import { useAtlasStore } from '../../store/useAtlasStore';
import { cityPaint, MASTERED, NO_LEVEL, STARTED, TESTING, UNSTUDIED } from './mapDraw';
import type { Scene, SceneIsland } from './mapScene';

const LEGEND: [number, string][] = [
  [UNSTUDIED, 'não estudado'],
  [STARTED, 'iniciado'],
  [TESTING, 'em teste'],
  [MASTERED, 'internalizado'],
  [NO_LEVEL, 'sem nível'],
];

const TEXT = 'text-[length:calc(18px*var(--zk-read-scale,1))]';

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-b border-zk-line px-2 py-2">
      <h3 className={`zk-display m-0 mb-1 font-normal text-zk-dim ${TEXT}`}>{title}</h3>
      {children}
    </section>
  );
}

/** Painel do Mapa: silhuetas das ilhas, hub notes, legenda e tráfego. */
export function MapPanel({
  scene,
  hubs,
  isMobile,
  onIsland,
}: {
  scene: Scene;
  hubs: { id: string; title: string; count: number }[];
  isMobile: boolean;
  onIsland: (island: SceneIsland) => void;
}) {
  const hub = useAtlasStore((s) => s.hub);
  const setHub = useAtlasStore((s) => s.setHub);
  const traffic = useAtlasStore((s) => s.traffic);
  const toggleTraffic = useAtlasStore((s) => s.toggleTraffic);
  const row = `zk-display flex w-full items-center gap-2 border-0 px-1 text-left ${TEXT}`;
  const minHeight = isMobile ? 44 : 34;
  const color = scene.islands[0]?.view.color ?? '#39ff88';

  return (
    <aside
      aria-label="Ilhas do mapa"
      className="absolute bottom-2 right-2 z-10 w-[min(270px,80%)] overflow-y-auto border border-zk-line bg-zk-panel"
      style={{ top: isMobile ? 56 : 48 }}
    >
      <Section title="> ilhas">
        {scene.islands.length === 0 && <p className={`zk-display m-0 text-zk-dim ${TEXT}`}>nenhuma ainda</p>}
        {scene.islands.map((i) => (
          <button key={i.view.key} type="button" onClick={() => onIsland(i)} className={row} style={{ minHeight, background: 'transparent', color: i.view.color }}>
            <svg aria-hidden="true" width={44} height={32} viewBox={`${i.geo.x} ${i.geo.y} ${i.geo.w} ${i.geo.h}`} className="flex-none">
              <path d={i.geo.land} fill="currentColor" fillOpacity={0.3} stroke="currentColor" strokeWidth={Math.max(i.geo.w, i.geo.h) / 40} />
            </svg>
            <span className="min-w-0 flex-1 truncate">{i.view.title}</span>
            <span className="flex-none text-zk-dim">{i.view.cities.length}</span>
          </button>
        ))}
      </Section>
      {hubs.length > 0 && (
        <Section title="> hub notes">
          {hubs.map((x) => {
            const on = x.id === hub;
            return (
              <button
                key={x.id}
                type="button"
                aria-pressed={on}
                onClick={() => setHub(on ? null : x.id)}
                className={row}
                style={{ minHeight, background: on ? '#19f2ff' : 'transparent', color: on ? '#04060b' : '#cfe9ee' }}
              >
                <span className="min-w-0 flex-1 truncate">{x.title}</span>
                <span className="flex-none">{x.count}</span>
              </button>
            );
          })}
        </Section>
      )}
      <Section title="> legenda">
        {LEGEND.map(([state, label]) => {
          const p = cityPaint(state, color);
          return (
            <div key={state} className={`zk-display flex items-center gap-2 text-zk-text ${TEXT}`}>
              <span aria-hidden="true" className="inline-block h-3 w-5 flex-none" style={{ background: p.fill, border: `1.5px solid ${p.stroke}` }} />
              {label}
            </div>
          );
        })}
        <p className={`zk-display m-0 mt-1 leading-tight text-zk-dim ${TEXT}`}>área = número de conexões</p>
      </Section>
      <div className="p-2">
        <button type="button" onClick={toggleTraffic} aria-pressed={!traffic} className={`zk-btn w-full ${TEXT}`} style={{ minHeight }}>
          {traffic ? 'PAUSAR TRÁFEGO' : 'LIGAR TRÁFEGO'}
        </button>
      </div>
    </aside>
  );
}
