import { useEffect } from 'react';
import { formatSI } from '../calculations/units';
import { Icon } from '../components/Icon';
import { frameAt, prefersReducedMotion, setPlayback, SPEEDS, usePlayback } from '../simulation/playback';
import { carriesCurrent, type FlowData } from '../simulation/flow';
import { resultIsCurrent } from '../simulation/current';
import { setView, useStore } from '../state/store';

/** The flow of the current result, when it belongs to the circuit on screen. */
export function useLiveFlow(): FlowData | null {
  return useStore((s) => (s.view.live && resultIsCurrent(s) && s.sim.result?.ok && s.sim.result.kind !== 'ac' ? s.sim.result.flow ?? null : null));
}

function TimeControls({ flow }: { flow: FlowData }) {
  const pb = usePlayback();
  const t = flow.time![frameAt(flow, pb.pos)];
  return (
    <>
      <button className="icon-btn" aria-label={pb.playing ? 'Pause' : 'Play'} title={pb.playing ? 'Pause' : 'Play'} onClick={() => setPlayback({ playing: !pb.playing })}>
        <Icon name={pb.playing ? 'pause' : 'play'} />
      </button>
      <input
        type="range"
        className="live-scrub"
        aria-label="Time"
        aria-valuetext={formatSI(t, 's', 4)}
        min={0}
        max={1000}
        value={Math.round(pb.pos * 1000)}
        onChange={(e) => setPlayback({ pos: +e.target.value / 1000, playing: false })}
      />
      <span className="mono live-time">t = {formatSI(t, 's', 3)}</span>
      <select aria-label="Playback speed" value={pb.speed} onChange={(e) => setPlayback({ speed: +e.target.value })}>
        {SPEEDS.map((x) => <option key={x} value={x}>{x}×</option>)}
      </select>
    </>
  );
}

/** Legend and time controls shown over the 2D view while a live result is displayed. */
export function LiveBar() {
  const flow = useLiveFlow();
  const isTran = !!flow?.time;
  useEffect(() => {
    if (isTran && prefersReducedMotion()) setPlayback({ playing: false });
  }, [isTran]);
  if (!flow) return null;
  let lo = 0;
  let hi = 0;
  for (const a of Object.values(flow.nets)) for (const x of a) {
    lo = Math.min(lo, x);
    hi = Math.max(hi, x);
  }
  return (
    <div className="live-bar" role="group" aria-label="Live circuit">
      {flow.time && <TimeControls flow={flow} />}
      <span className="live-legend" title="Wire colour shows the net voltage. Dots move with conventional current; their speed grows with the square root of the current, relative to the largest one.">
        <span className="mono">{lo < -1e-6 ? formatSI(lo, 'V', 3) : '0 V'}</span>
        <i className={lo < -1e-6 ? 'scale both' : 'scale'} aria-hidden="true" />
        <span className="mono">{formatSI(hi, 'V', 3)}</span>
        <span className="muted live-max">Highest current</span>
        <span className="mono">{formatSI(carriesCurrent(flow) ? flow.maxCurrent : 0, 'A', 3)}</span>
      </span>
      <button className="icon-btn" aria-label="Turn off live view" title="Turn off live view (L)" onClick={() => setView({ live: false })}>
        <Icon name="close" />
      </button>
    </div>
  );
}
