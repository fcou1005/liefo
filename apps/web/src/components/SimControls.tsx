import { ALL_STRATEGIES, type StrategyId } from '@liefo/engine';
import { useState } from 'react';
import { simClient } from '../sim/client';
import type { Speed } from '../sim/protocol';
import { useMeta } from '../state/mirror';
import { clock, STRATEGY_LABELS } from '../ui/format';

const SPEEDS: Speed[] = [1, 5, 20];
const SINCE: Record<StrategyId, string> = { naive: '', greedy: 'folgt', optimized: 'folgt' };

export function SimControls() {
  const meta = useMeta();
  const [seed, setSeed] = useState<string>('');
  if (!meta) return null;
  const seedValue = seed === '' ? String(meta.seed) : seed;
  if (meta.live) {
    // real time: no pause, time lapse or reset while the live session runs
    return (
      <div className="controls" data-testid="sim-controls">
        <div className="clock" data-testid="sim-clock" title="Echtzeit">
          {clock(meta.now, true)}
        </div>
        <span className="badge ok" title="Echte Uhrzeit, Bestellungen über die Live-API">LIVE · Echtzeit</span>
        <label className="field">
          <span>Strategie</span>
          <select value={meta.strategy} onChange={(e) => simClient.setStrategy(e.target.value as StrategyId)} data-testid="strategy">
            {ALL_STRATEGIES.map((id) => (
              <option key={id} value={id} disabled={!meta.available.includes(id)}>
                {STRATEGY_LABELS[id]}
              </option>
            ))}
          </select>
        </label>
      </div>
    );
  }
  return (
    <div className="controls" data-testid="sim-controls">
      <div className="clock" data-testid="sim-clock" title="Sim-Zeit">
        {clock(meta.now, true)}
      </div>
      <button
        className={`btn ${meta.running ? '' : 'btn-primary'}`}
        onClick={() => (meta.running ? simClient.pause() : simClient.play())}
        data-testid="play-pause"
      >
        {meta.running ? '❚❚ Pause' : '▶ Start'}
      </button>
      <div className="seg" role="group" aria-label="Zeitraffer">
        {SPEEDS.map((s) => (
          <button key={s} className={meta.speed === s ? 'on' : ''} onClick={() => simClient.setSpeed(s)}>
            {s}×
          </button>
        ))}
      </div>
      <label className="field">
        <span>Strategie</span>
        <select value={meta.strategy} onChange={(e) => simClient.setStrategy(e.target.value as StrategyId)} data-testid="strategy">
          {ALL_STRATEGIES.map((id) => (
            <option key={id} value={id} disabled={!meta.available.includes(id)}>
              {STRATEGY_LABELS[id]}
              {meta.available.includes(id) ? '' : ` (${SINCE[id]})`}
            </option>
          ))}
        </select>
      </label>
      <label className="field seed">
        <span>Seed</span>
        <input value={seedValue} inputMode="numeric" onChange={(e) => setSeed(e.target.value.replace(/\D/g, ''))} />
      </label>
      <button
        className="btn"
        onClick={() => {
          simClient.reset(Number(seedValue) || 42, meta.strategy);
          setSeed('');
        }}
        title="Zustand verwerfen und mit diesem Seed neu starten"
      >
        ↺ Reset
      </button>
      <span
        className={`badge ${meta.router === 'graph' ? 'ok' : 'warn'}`}
        title={meta.router === 'graph' ? `Straßengraph mit ${meta.graph.vertices.toLocaleString('de-DE')} Knoten` : 'Luftlinie × 1,35 mit Profilgeschwindigkeit'}
        data-testid="router-badge"
      >
        {meta.router === 'graph' ? 'Straßengraph' : meta.graph.status === 'loading' ? 'Graph lädt …' : 'Luftlinie × 1,35'}
      </span>
    </div>
  );
}
